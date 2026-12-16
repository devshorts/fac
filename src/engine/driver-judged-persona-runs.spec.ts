import { describe, expect, it, onTestFinished } from 'vitest';

import type { TaskState } from '../tasks/task-state.js';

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

  onTestFinished(() => {
    fixture.h.dispose();
  });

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
