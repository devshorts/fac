import path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';

import type { TaskState } from '../tasks/task-state.js';

import { CoarseFileClock } from '../testing/coarse-file-clock.js';
import { DriverHarness } from '../testing/driver-harness.js';

/** A held parent task (T-001) and the parts of it that a test adds, in a repo whose workflow is plan -> build. */
class SplitFixture {
  readonly h = DriverHarness.create({
    workflow: {
      stages: [
        { name: 'plan', description: 'Plan', persona: 'planner' },
        { name: 'build', description: 'Build', persona: 'builder' },
      ],
    },
    personas: [
      { name: 'planner', description: 'Plans', prompt: 'You plan.' },
      { name: 'builder', description: 'Builds', prompt: 'You build.' },
    ],
  });
  readonly parent = this.h.newTask('Add billing');

  addPart(title: string, after: string[] = []): TaskState {
    return this.h.app.newTask({ title, brief: '', after, parent: this.parent.id, hold: { source: 'cli' } }).task;
  }

  deleteParent(): void {
    this.setStatus(this.parent.id, 'done');
    this.h.app.clean(this.parent.id, { force: false });
    this.h.app.deleteTask(this.parent.id);
  }

  /** The first message of each run so far. */
  prompts(): string[] {
    return this.h.runner.runs.map(run => run.request.firstMessage);
  }

  setStatus(taskId: string, status: TaskState['status']): void {
    this.h.store.save({ ...this.h.task(taskId), status });
  }
}

/** Disposed when the test ends. */
function split(): SplitFixture {
  const fixture = new SplitFixture();

  onTestFinished(() => fixture.h.dispose());

  return fixture;
}

describe('the prompt of a task with a parent', () => {
  it("shows each sibling's status as of the run's start", async () => {
    const tasks = split();
    const task = tasks.addPart('Add invoices');
    const sibling = tasks.addPart('Add export', [task.id]);

    const during = () => {
      tasks.setStatus(sibling.id, 'done');
    };

    tasks.h.runner.enqueue({ turns: [{ text: 'Planned.', during }] }, { turns: [{ text: 'Built.' }] });

    await tasks.h.drive(task.id);

    const [plan, build] = tasks.prompts();
    expect(plan).toContain('This task is a part of T-001 Add billing.');
    expect(plan).toContain('- T-003 Add export (status ready, branch factory/T-003-add-export)');
    expect(plan).toContain('Directly after this task: T-003');
    expect(build).toContain('- T-003 Add export (status done, branch factory/T-003-add-export)');
  });

  it('names a deleted parent by id and still lists the siblings', async () => {
    const tasks = split();
    const task = tasks.addPart('Add invoices');
    tasks.addPart('Add export');
    tasks.deleteParent();
    tasks.h.runner.enqueue({ turns: [{ text: 'Planned.' }] }, { turns: [{ text: 'Built.' }] });

    await tasks.h.drive(task.id);

    const [plan] = tasks.prompts();
    expect(plan).toContain('This task is a part of T-001 (its title is no longer available).');
    expect(plan).toContain('- T-003 Add export (status ready, branch factory/T-003-add-export)');
  });
});

/** A harness over a repo whose only stage has a planner write plan.md, disposed when the test ends. */
function planHarness(): DriverHarness {
  const h = DriverHarness.create({
    workflow: { stages: [{ name: 'plan', description: 'Plan it', persona: 'planner' }] },
    personas: [{ name: 'planner', description: 'Plans', prompt: 'You plan.', writes: ['plan.md'] }],
  });

  onTestFinished(() => {
    h.dispose();
  });

  return h;
}

function planFile(h: DriverHarness, task: TaskState): string {
  return path.join(h.repo.paths.taskDir(task.id), 'plan.md');
}

/** A task resumed after a run that wrote `# Plan` on the clock and was then paused, so the plan stage runs again. */
async function resumedTask(h: DriverHarness, clock: CoarseFileClock): Promise<TaskState> {
  const task = h.newTask();

  const during = () => {
    clock.write(planFile(h, task), '# Plan');
    h.append(task.id, { type: 'pause', at: h.at() });
  };

  h.runner.enqueue({ turns: [{ text: 'Planned.', during }] });
  const paused = await h.drive(task.id);
  expect(paused).toMatchObject({ status: 'paused', stage: 'plan' });
  h.app.resume(task.id);

  return task;
}

describe('the check that a persona wrote its outputs', () => {
  it.each([
    { rewrite: 'a rewrite', content: '# Plan v2' },
    { rewrite: 'a rewrite with identical content', content: '# Plan' },
  ])('accepts $rewrite in the same file clock tick as the previous write', async ({ content }) => {
    const h = planHarness();
    const clock = new CoarseFileClock();
    const task = await resumedTask(h, clock);

    const during = () => {
      clock.write(planFile(h, task), content);
    };

    h.runner.enqueue({ turns: [{ text: 'Planned again.', during }] });
    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(h.taskFile(task.id, 'plan.md')).toBe(content);
  });

  it('accepts a new file stamped with a tick before the run started', async () => {
    const h = planHarness();
    const clock = new CoarseFileClock();
    const task = h.newTask();

    const during = () => {
      clock.write(planFile(h, task), '# Plan');
    };

    h.runner.enqueue({ turns: [{ text: 'Planned.', during }] });
    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
  });

  it('blocks a run that leaves the file of an earlier run as it was', async () => {
    const h = planHarness();
    const task = await resumedTask(h, new CoarseFileClock());

    h.runner.enqueue({ turns: [{ text: 'Nothing to change.' }] });
    const blocked = await h.drive(task.id);

    expect(blocked).toMatchObject({ status: 'blocked', note: 'planner did not write plan.md' });
    expect(h.taskFile(task.id, 'plan.md')).toBe('# Plan');
  });
});
