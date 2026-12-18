import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

import type { WorkflowInput } from '../../testing/temp-repo.js';

import { type TaskState, TaskStatusSchema } from '../../tasks/task-state.js';
import { GhDriverHarness } from '../../testing/gh-driver-harness.js';
import { SettableClockEnv } from '../../testing/settable-clock-env.js';

const NOW = '2026-03-01T12:00:00.000Z';
const MS_PER_DAY = 86_400_000;

const STAGES: WorkflowInput['stages'] = [{ name: 'ship', description: 'Ship', run: 'true' }];

/** A repo whose workflow keeps done tasks for 7 days, with the clock at NOW. */
class PruneFixture extends GhDriverHarness {
  constructor(workflow: WorkflowInput = { pruneAfterDays: 7, stages: STAGES }) {
    super({ workflow, env: new SettableClockEnv(new Date(NOW)) });
  }

  driverLog(taskId: string): string {
    return fs.readFileSync(this.h.repo.paths.driverLogFile(taskId), 'utf8');
  }

  /** A task without a worktree that became done `daysAgo` days before NOW. */
  finished(title: string, daysAgo: number): TaskState {
    return this.rested(title, { status: 'done', daysAgo });
  }

  hasFolder(taskId: string): boolean {
    return fs.existsSync(this.h.repo.paths.taskDir(taskId));
  }

  /** A task without a worktree that last changed `daysAgo` days before NOW. */
  rested(title: string, { status, daysAgo }: { status: TaskState['status']; daysAgo: number }): TaskState {
    const { id } = this.h.newTask(title);
    this.h.setStatus(id, 'done');
    this.h.app.clean(id, { force: false });

    return this.save(id, { status, updatedAt: new Date(Date.parse(NOW) - daysAgo * MS_PER_DAY).toISOString() });
  }
}

describe('FactoryApp.pruneDoneTasks', () => {
  it('prunes nothing without the setting', () => {
    const f = new PruneFixture({ stages: STAGES });
    const old = f.finished('Old', 400);

    expect(f.h.app.pruneDoneTasks()).toEqual([]);
    expect(f.hasFolder(old.id)).toBe(true);
  });

  it('removes a task done 8 days ago and keeps its branch', () => {
    const f = new PruneFixture();
    const old = f.finished('Old', 8);

    expect(f.h.app.pruneDoneTasks()).toEqual([old.id]);
    expect(f.hasFolder(old.id)).toBe(false);
    expect(f.h.repo.git('branch', '--list', old.branch)).toContain(old.branch);
  });

  it('keeps a task done 6 days ago', () => {
    const f = new PruneFixture();
    const recent = f.finished('Recent', 6);

    expect(f.h.app.pruneDoneTasks()).toEqual([]);
    expect(f.hasFolder(recent.id)).toBe(true);
  });

  it.each(TaskStatusSchema.options.filter(status => status !== 'done'))('keeps an old task that is %s', status => {
    const f = new PruneFixture();
    const old = f.rested('Old', { status, daysAgo: 400 });

    expect(f.h.app.pruneDoneTasks()).toEqual([]);
    expect(f.hasFolder(old.id)).toBe(true);
  });

  it('skips a done task whose worktree is left and prunes the rest', () => {
    const f = new PruneFixture();
    const left = f.h.newTask('Left');
    f.save(left.id, { status: 'done', updatedAt: '2025-01-01T00:00:00.000Z' });
    const old = f.finished('Old', 8);

    expect(f.h.app.pruneDoneTasks()).toEqual([old.id]);
    expect(f.hasFolder(left.id)).toBe(true);
    expect(f.h.worktreeExists(left)).toBe(true);
  });

  it('skips a done task with a live driver', () => {
    const f = new PruneFixture();
    const driven = f.finished('Driven', 8);
    const lock = f.h.lock(driven.id);

    const pruned = f.h.app.pruneDoneTasks();
    lock.release();

    expect(pruned).toEqual([]);
    expect(f.hasFolder(driven.id)).toBe(true);
  });

  it('prunes a done task that a started task depends on', () => {
    const f = new PruneFixture();
    const old = f.finished('Old', 8);
    const waiter = f.h.newTask('Waiter');
    f.save(waiter.id, { status: 'paused', dependsOn: [old.id] });

    expect(f.h.app.pruneDoneTasks()).toEqual([old.id]);
    expect(f.h.task(waiter.id).dependsOn).toEqual([]);
  });

  it('updates every dependant and leaves the queue to the caller', () => {
    const f = new PruneFixture();
    const first = f.finished('First', 8);
    const second = f.finished('Second', 9);
    const next = f.h.newTask('Next');
    f.save(next.id, { dependsOn: [first.id, second.id], hold: undefined });

    expect(f.h.app.pruneDoneTasks()).toEqual([first.id, second.id]);
    expect(f.h.task(next.id).dependsOn).toEqual([]);
    expect(f.h.starter.started).toEqual([]);

    f.h.app.startQueued();

    expect(f.h.starter.started).toEqual([next.id]);
  });
});

describe('FactoryApp.drive with pruneAfterDays', () => {
  it("prunes when a driver's task rests and logs the ids", async () => {
    const f = new PruneFixture();
    const old = f.finished('Old', 8);
    const driven = f.h.newTask('Driven');

    const { task } = await f.h.driveApp(driven.id);

    expect(task.status).toBe('done');
    expect(f.hasFolder(old.id)).toBe(false);
    expect(f.hasFolder(driven.id)).toBe(true);
    expect(f.driverLog(driven.id)).toContain(`pruned ${old.id}\n`);
  });

  it('does not fail the drive of an old done task that it prunes', async () => {
    const f = new PruneFixture();
    const old = f.finished('Old', 8);

    const { task } = await f.h.driveApp(old.id);

    expect(task.id).toBe(old.id);
    expect(f.hasFolder(old.id)).toBe(false);
  });
});
