import fs from 'node:fs';
import path from 'node:path';
import { it as base, describe, expect } from 'vitest';

import type { TaskState } from '../../../tasks/task-state.js';
import type { WorkflowInput } from '../../../testing/temp-repo.js';

import { DriverHarness } from '../../../testing/driver-harness.js';

const COOKED = { turns: [{ text: 'Cooked.' }] };

const cook = { name: 'cook', description: 'Cook', persona: 'chef' };

const serve = {
  name: 'serve',
  description: 'Serve',
  run: 'printf "%s\\n" "$FAC_TASK_ID" >> "$FAC_REPO_ROOT/served.txt"',
  waitForDependencies: true,
};

/** A repo whose tasks cook with an agent that always passes, then serve by adding their id to one file. */
class Kitchen {
  readonly h: DriverHarness;

  constructor(stages: WorkflowInput['stages'] = [cook, serve], maxParallel = 3) {
    this.h = DriverHarness.create({
      workflow: { maxParallel, stages },
      personas: [{ name: 'chef', description: 'Cooks', prompt: 'You cook.' }],
    });
  }

  /** Drives the task with one scripted agent run. */
  async cook(taskId: string): Promise<TaskState> {
    this.h.runner.enqueue(COOKED);

    return this.h.drive(taskId);
  }

  dependOn(taskId: string, ...dependencies: string[]): void {
    dependencies.forEach(id => {
      this.h.app.addDependency(taskId, id);
    });
  }

  served(): string[] {
    const file = path.join(this.h.repo.paths.repoRoot, 'served.txt');

    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n') : [];
  }

  /** The ids started since the last call. */
  takeStarted(): string[] {
    return this.h.starter.started.splice(0);
  }

  /** The ids of new tasks, all held so that only a spec starts them. */
  tasks(...titles: string[]): string[] {
    return titles.map(title => this.h.newTask(title).id);
  }
}

/** Each test opens its own kitchen, which closes after it. */
const it = base.extend(
  'openKitchen',
  ({ onTestFinished }) =>
    (...options: ConstructorParameters<typeof Kitchen>): Kitchen => {
      const kitchen = new Kitchen(...options);
      onTestFinished(() => kitchen.h.dispose());

      return kitchen;
    }
);

describe('TaskDriver at a stage with waitForDependencies', () => {
  it('holds an overridden task until its dependency is done', async ({ openKitchen }) => {
    const kitchen = openKitchen();
    const [first = '', second = ''] = kitchen.tasks('First', 'Second');
    kitchen.dependOn(second, first);

    expect(() => {
      kitchen.h.app.resume(second);
    }).toThrow(`${second} waits for ${first}`);

    kitchen.h.app.forceRun(second, { ignoreDependencies: true });
    expect(kitchen.takeStarted()).toEqual([second]);

    const waiting = await kitchen.cook(second);

    expect(waiting).toMatchObject({ stage: 'serve', status: 'awaiting_tasks' });
    expect(waiting.runs.map(run => run.stage)).toEqual(['cook']);

    expect(() => {
      kitchen.h.app.forceRun(second, { ignoreDependencies: true });
    }).toThrow(`${second} waits at "serve" for ${first}`);

    expect(kitchen.takeStarted()).toEqual([]);

    expect((await kitchen.cook(first)).status).toBe('done');
    expect((await kitchen.h.drive(second)).status).toBe('done');
    expect(kitchen.served()).toEqual([first, second]);
  });

  it('holds a task for a dependency added after it started', async ({ openKitchen }) => {
    const kitchen = openKitchen();
    const [first = '', second = ''] = kitchen.tasks('First', 'Second');

    kitchen.h.runner.enqueue({
      turns: [
        {
          text: 'Cooked.',
          during: () => {
            kitchen.dependOn(second, first);
          },
        },
      ],
    });

    const waiting = await kitchen.h.drive(second);

    expect(waiting).toMatchObject({ stage: 'serve', status: 'awaiting_tasks', dependsOn: [first] });

    await kitchen.cook(first);
    await kitchen.h.drive(second);

    expect(kitchen.served()).toEqual([first, second]);
  });

  it('starts a queued task while another waits', async ({ openKitchen }) => {
    const kitchen = openKitchen([cook, serve], 1);
    const [first = '', second = '', queued = ''] = kitchen.tasks('First', 'Second', 'Queued');
    kitchen.dependOn(second, first);
    kitchen.h.app.setHold(queued, undefined);
    kitchen.takeStarted();
    kitchen.h.runner.enqueue(COOKED);

    const { task } = await kitchen.h.driveApp(second);

    expect(task.status).toBe('awaiting_tasks');
    expect(kitchen.takeStarted()).toEqual([queued]);
  });

  it('continues when the last dependency is done', async ({ openKitchen }) => {
    const kitchen = openKitchen();
    const [first = '', second = '', third = ''] = kitchen.tasks('First', 'Second', 'Third');
    kitchen.dependOn(second, first, third);
    kitchen.h.runner.enqueue(COOKED, COOKED, COOKED);
    await kitchen.h.driveApp(second);

    await kitchen.h.driveApp(first);
    expect(kitchen.takeStarted()).toEqual([]);

    await kitchen.h.driveApp(third);
    expect(kitchen.takeStarted()).toEqual([second]);

    const { task } = await kitchen.h.driveApp(second);

    expect(task.status).toBe('done');
    expect(kitchen.h.app.inboxEvents(second)).toEqual([]);
    expect(kitchen.served()).toEqual([first, third, second]);
  });

  it('does not wait when no stage asks for it', async ({ openKitchen }) => {
    const { waitForDependencies: _wait, ...plainServe } = serve;
    const kitchen = openKitchen([cook, plainServe]);
    const [first = '', second = ''] = kitchen.tasks('First', 'Second');
    kitchen.dependOn(second, first);

    expect((await kitchen.cook(second)).status).toBe('done');
    expect(kitchen.served()).toEqual([second]);
  });

  it('waits after the gate', async ({ openKitchen }) => {
    const kitchen = openKitchen([{ ...cook, gate: 'human' }, serve]);
    const [first = '', second = ''] = kitchen.tasks('First', 'Second');
    kitchen.dependOn(second, first);

    expect(await kitchen.cook(second)).toMatchObject({ stage: 'cook', status: 'awaiting_gate' });
    kitchen.h.app.approve(second, 'cli');

    expect(await kitchen.h.drive(second)).toMatchObject({ stage: 'serve', status: 'awaiting_tasks' });
  });

  it('waits at a stage that the size of the task skips', async ({ openKitchen }) => {
    const kitchen = openKitchen([cook, { ...serve, sizes: ['large'] }]);
    const [first = ''] = kitchen.tasks('First');
    const second = kitchen.h.newTask('Second', 'small').id;
    kitchen.dependOn(second, first);

    expect((await kitchen.cook(second)).status).toBe('awaiting_tasks');
  });

  it('pauses a waiting task, which waits again once it resumes', async ({ openKitchen }) => {
    const kitchen = openKitchen();
    const [first = '', second = ''] = kitchen.tasks('First', 'Second');
    kitchen.dependOn(second, first);
    await kitchen.cook(second);

    kitchen.h.app.pause(second, { source: 'cli' });
    expect((await kitchen.h.drive(second)).status).toBe('paused');

    kitchen.h.app.resume(second);
    expect((await kitchen.h.drive(second)).status).toBe('awaiting_tasks');
  });

  it('cancels a waiting task', async ({ openKitchen }) => {
    const kitchen = openKitchen();
    const [first = '', second = ''] = kitchen.tasks('First', 'Second');
    kitchen.dependOn(second, first);
    await kitchen.cook(second);

    await kitchen.h.app.cancel(second, { source: 'cli' });

    expect(kitchen.h.task(second).status).toBe('cancelled');
    expect(kitchen.served()).toEqual([]);
  });

  it('keeps waiting for a cancelled dependency until it is removed', async ({ openKitchen }) => {
    const kitchen = openKitchen();
    const [first = '', second = ''] = kitchen.tasks('First', 'Second');
    kitchen.dependOn(second, first);
    await kitchen.cook(second);

    await kitchen.h.app.cancel(first, { source: 'cli' });

    expect(kitchen.h.app.getTask(second)).toMatchObject({
      waitsFor: [first],
      ended: { cancelled: [first] },
      needsYou: true,
    });

    expect(kitchen.takeStarted()).toEqual([]);

    expect(kitchen.h.app.removeDependency(second, first)).toEqual([second]);
    expect((await kitchen.h.drive(second)).status).toBe('done');
  });

  it('refuses to resume a waiting task until its dependency is done', async ({ openKitchen }) => {
    const kitchen = openKitchen();
    const [first = '', second = ''] = kitchen.tasks('First', 'Second');
    kitchen.dependOn(second, first);
    await kitchen.cook(second);
    kitchen.takeStarted();

    expect(() => {
      kitchen.h.app.resume(second);
    }).toThrow(`${second} waits at "serve" for ${first}`);

    expect(kitchen.takeStarted()).toEqual([]);

    await kitchen.cook(first);
    kitchen.h.app.resume(second);
    expect(kitchen.takeStarted()).toEqual([second]);
  });
});
