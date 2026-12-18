import fs from 'node:fs';
import path from 'node:path';
import { it as base, describe, expect } from 'vitest';
import YAML from 'yaml';

import type { TaskState, TaskStatus } from '../../../tasks/task-state.js';

import { DriverHarness } from '../../../testing/driver-harness.js';

const COOKED = { turns: [{ text: 'Cooked.' }] };
const BURNT = { turns: [{ text: 'Burnt.' }], exitCode: 2 };

const OVER_AN_HOUR_MS = 61 * 60_000;
const LONG_AGO = '2026-01-01T00:00:00.000Z';

/** Conflicts while <root>/conflict-<id> exists; otherwise logs its start and end and keeps a copy of its state. */
const SERVE = `
cd "$FAC_REPO_ROOT"
if [ -e "conflict-$FAC_TASK_ID" ]; then
  echo "rebase conflict: $FAC_TASK_ID; conflicting files:" >&2
  echo menu.txt >&2
  exit 1
fi
cp "$FAC_TASK_DIR/state.yaml" "serving-$FAC_TASK_ID.yaml"
echo "start $FAC_TASK_ID" >> served.txt
sleep 0.2
echo "end $FAC_TASK_ID" >> served.txt
`;

/** A repo whose tasks cook with an agent, then serve one at a time with a command that can report a conflict. */
class ConflictKitchen {
  readonly h = DriverHarness.create({
    workflow: {
      stages: [
        { name: 'cook', description: 'Cook', persona: 'chef' },
        { name: 'serve', description: 'Serve', run: SERVE, onFail: 'cook', waitForConflicts: true },
      ],
    },
    personas: [{ name: 'chef', description: 'Cooks', prompt: 'You cook.' }],
  });

  clearConflict(taskId: string): void {
    fs.rmSync(this.conflictFile(taskId));
  }

  /** Drives the task through one cooking run. */
  async cook(taskId: string): Promise<TaskState> {
    this.h.runner.enqueue(COOKED);

    return this.h.drive(taskId);
  }

  /** Drives the task into a conflict and leaves it ready to cook again, as between two drivers. */
  async leaveInConflict(taskId: string): Promise<TaskState> {
    fs.writeFileSync(this.conflictFile(taskId), '');
    this.h.runner.enqueue(COOKED, BURNT);
    await this.h.drive(taskId);
    this.h.setStatus(taskId, 'ready');

    return this.h.task(taskId);
  }

  /** The state of the task while it served. */
  servedState(taskId: string): TaskState {
    return YAML.parse(fs.readFileSync(this.rootFile(`serving-${taskId}.yaml`), 'utf8')) as TaskState;
  }

  /** "start <id>" and "end <id>" in the order they happened. */
  servings(): string[] {
    const file = this.rootFile('served.txt');

    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n') : [];
  }

  tasks(...titles: string[]): string[] {
    return titles.map(title => this.h.newTask(title).id);
  }

  private conflictFile(taskId: string): string {
    return this.rootFile(`conflict-${taskId}`);
  }

  private rootFile(name: string): string {
    return path.join(this.h.repo.paths.repoRoot, name);
  }
}

function serving(...ids: string[]): string[] {
  return ids.flatMap(id => [`start ${id}`, `end ${id}`]);
}

/** Each test opens its own kitchen, which closes after it. */
const it = base.extend('kitchen', ({ onTestFinished }) => {
  const kitchen = new ConflictKitchen();
  onTestFinished(() => kitchen.h.dispose());

  return kitchen;
});

describe('TaskDriver at a stage with waitForConflicts', () => {
  it('holds another task while one resolves a conflict', async ({ kitchen }) => {
    const [first = '', second = ''] = kitchen.tasks('First', 'Second');
    const conflicted = await kitchen.leaveInConflict(first);

    const waiting = await kitchen.cook(second);

    expect(conflicted).toMatchObject({ stage: 'cook', status: 'ready', openConflict: { stage: 'serve' } });
    expect(waiting).toMatchObject({ stage: 'serve', status: 'awaiting_tasks' });
    expect(waiting.heldSince).toBeDefined();
    expect(waiting.runs.map(run => run.stage)).toEqual(['cook']);
    expect(kitchen.h.app.getTask(second).stageHold).toEqual({ taskId: first, reason: 'conflict' });
    expect(kitchen.servings()).toEqual([]);
  });

  it('lets waiting tasks in one at a time, in id order', async ({ kitchen }) => {
    const [first = '', second = '', third = ''] = kitchen.tasks('First', 'Second', 'Third');
    await kitchen.leaveInConflict(first);
    await kitchen.cook(second);
    await kitchen.cook(third);

    kitchen.clearConflict(first);
    const served = await kitchen.cook(first);

    expect(served.status).toBe('done');
    expect(served).not.toHaveProperty('openConflict');

    expect((await kitchen.h.drive(third)).status).toBe('awaiting_tasks');
    expect(kitchen.h.app.getTask(third).stageHold).toEqual({ taskId: second, reason: 'turn' });

    expect((await kitchen.h.drive(second)).status).toBe('done');
    expect((await kitchen.h.drive(third)).status).toBe('done');
    expect(kitchen.servings()).toEqual(serving(first, second, third));
  });

  it.for<TaskStatus>(['blocked', 'failed', 'paused', 'cancelled'])(
    'lets a waiting task in once the conflicted one is %s',
    async (status, { kitchen }) => {
      const [first = '', second = ''] = kitchen.tasks('First', 'Second');
      await kitchen.leaveInConflict(first);
      expect((await kitchen.cook(second)).status).toBe('awaiting_tasks');

      kitchen.h.setStatus(first, status);
      const served = await kitchen.h.drive(second);

      expect(served.status).toBe('done');
      expect(served).not.toHaveProperty('heldSince');
      expect(kitchen.servings()).toEqual(serving(second));
    }
  );

  it('keeps the hold through a second conflict', async ({ kitchen }) => {
    const [first = '', second = ''] = kitchen.tasks('First', 'Second');
    const once = await kitchen.leaveInConflict(first);
    await kitchen.cook(second);

    const twice = await kitchen.leaveInConflict(first);

    expect(twice.conflictLoops.serve).toBe(2);
    expect(twice.openConflict).toEqual(once.openConflict);
    expect((await kitchen.h.drive(second)).status).toBe('awaiting_tasks');
  });

  it('goes ahead after the limit and says so', async ({ kitchen }) => {
    const [first = '', second = ''] = kitchen.tasks('First', 'Second');
    await kitchen.leaveInConflict(first);
    const held = await kitchen.cook(second);
    const heldSince = new Date(kitchen.h.env.now().getTime() - OVER_AN_HOUR_MS).toISOString();
    kitchen.h.store.save({ ...held, heldSince });

    const served = await kitchen.h.drive(second);

    expect(served.status).toBe('done');

    expect(kitchen.servedState(second).note).toBe(
      `went ahead after 60 minutes: ${first} has not merged its conflict fix`
    );
  });

  it('admits one of two drivers', async ({ kitchen }) => {
    const [first = '', second = '', third = ''] = kitchen.tasks('First', 'Second', 'Third');
    await kitchen.leaveInConflict(first);
    await kitchen.cook(second);
    await kitchen.cook(third);
    kitchen.h.setStatus(first, 'cancelled');

    await Promise.all([kitchen.h.drive(second), kitchen.h.drive(third)]);
    await kitchen.h.drive(third);

    expect(kitchen.servings()).toEqual(serving(second, third));
  });

  it('starts the limit again after a pause', async ({ kitchen }) => {
    const [first = '', second = ''] = kitchen.tasks('First', 'Second');
    await kitchen.leaveInConflict(first);
    const held = await kitchen.cook(second);
    kitchen.h.store.save({ ...held, heldSince: LONG_AGO });

    kitchen.h.app.pause(second, { source: 'cli' });
    const paused = await kitchen.h.drive(second);
    kitchen.h.app.resume(second);
    const again = await kitchen.h.drive(second);

    expect(paused.status).toBe('paused');
    expect(paused).not.toHaveProperty('heldSince');
    expect(again.status).toBe('awaiting_tasks');
    expect(again.heldSince).not.toBe(LONG_AGO);
  });
});
