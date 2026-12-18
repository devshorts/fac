import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

import type { TaskState } from '../../tasks/task-state.js';
import type { CancelReport, CancelStep } from '../engine-contracts.js';

import { BriefFixture } from '../../testing/brief-fixture.js';
import { GhDriverHarness } from '../../testing/gh-driver-harness.js';
import { FactoryError } from '../errors.js';

/** A GhDriverHarness with readers for what cancel leaves behind. */
class CancelFixture extends GhDriverHarness {
  /** Sets a finished status and removes the worktree, as the cleanup stage or cancel would. */
  finish(taskId: string, status: 'cancelled' | 'done'): void {
    this.h.setStatus(taskId, status);
    this.h.app.clean(taskId, { force: false });
  }

  localBranch(task: TaskState): string {
    return this.h.repo.git('branch', '--list', task.branch);
  }

  newTask(title = 'Add login', after: readonly string[] = []): TaskState {
    return this.h.app.newTask({ title, brief: 'Let users log in.', hold: { source: 'cli' }, after }).task;
  }

  prCloseCalls(): string[] {
    return this.gh.calls().filter(call => call.startsWith('pr close'));
  }

  /** Adds a bare origin and pushes the task branch to it. */
  pushBranch(task: TaskState): void {
    this.h.repo.addBareOrigin();
    this.h.repo.git('push', '-q', 'origin', task.branch);
  }

  remoteBranch(task: TaskState): string {
    return this.h.repo.originGit('branch', '--list', task.branch);
  }
}

/** A CancelFixture whose tasks build with an agent, then land once their dependencies are done. */
class WaitingCancelFixture extends CancelFixture {
  constructor() {
    super({
      workflow: {
        stages: [
          { name: 'build', description: 'Build', persona: 'builder' },
          { name: 'land', description: 'Land', run: 'true', waitForDependencies: true },
        ],
      },
    });
  }

  /** The id of a new task that has built and waits at land for `after`. */
  async waiter(title: string, after: string): Promise<string> {
    const { id } = this.newTask(title, [after]);
    this.h.runner.enqueue({ turns: [{ text: 'Built.' }] });
    await this.h.drive(id);

    return id;
  }
}

function outcomes(report: CancelReport): Record<CancelStep, string> {
  return Object.fromEntries(report.steps.map(step => [step.step, step.outcome])) as Record<CancelStep, string>;
}

describe('FactoryApp.cancel', () => {
  it('kills a running driver and removes the worktree and branch', async () => {
    const f = new CancelFixture();
    const task = f.newTask();
    let cancelling: Promise<CancelReport> | undefined;

    f.h.runner.enqueue({
      turns: [
        {
          text: 'Working.',
          during: () => {
            cancelling = f.h.app.cancel(task.id, { source: 'cli' });
          },
        },
      ],
    });

    await f.h.drive(task.id);
    const report = await cancelling;

    expect(f.h.task(task.id).status).toBe('cancelled');
    expect(f.h.store.isDriverAlive(task.id)).toBe(false);
    expect(f.h.worktreeExists(task)).toBe(false);
    expect(f.localBranch(task)).toBe('');
    expect(report?.failed).toBe(false);
    expect(report?.steps.find(step => step.step === 'driver')?.outcome).toBe('done');
  });

  it('waits for a running brief update to end', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    const update = f.lockBrief(task.id);

    const cancelling = f.h.app.cancel(task.id, { source: 'cli' });
    expect(f.h.task(task.id).status).toBe('ready');
    update.release();
    const report = await cancelling;

    expect(f.h.task(task.id).status).toBe('cancelled');
    expect(report.steps[0]).toMatchObject({ step: 'driver', outcome: 'done' });
  });

  it('records the source and reason in the inbox and the note', async () => {
    const f = new CancelFixture();
    const task = f.newTask();

    await f.h.app.cancel(task.id, { source: 'cli', reason: 'dup of T-010' });

    expect(f.h.app.inboxEvents(task.id).at(-1)).toMatchObject({
      type: 'cancel',
      source: 'cli',
      reason: 'dup of T-010',
    });

    expect(f.h.task(task.id)).toMatchObject({ status: 'cancelled', note: 'cancelled by cli: dup of T-010' });
  });

  it('reports each step in order for a task without a driver, PR or remote', async () => {
    const f = new CancelFixture();
    const task = f.newTask();

    const report = await f.h.app.cancel(task.id, { source: 'tui' });

    expect(report.steps.map(step => `${step.step} ${step.outcome}`)).toEqual([
      'driver skipped',
      'status done',
      'queue skipped',
      'worktree done',
      'branch done',
      'pull-request skipped',
      'remote-branch skipped',
    ]);

    expect(report.failed).toBe(false);
    expect(f.prCloseCalls()).toEqual([]);
  });

  it('drops the task from the queue and from its dependents', async () => {
    const f = new CancelFixture();
    const first = f.newTask('First');
    const second = f.newTask('Second', [first.id]);

    await f.h.app.cancel(first.id, { source: 'cli' });

    const queue = f.h.app.queue();
    expect(queue.map(entry => entry.view.task.id)).toEqual([second.id]);
    expect(f.h.task(second.id).dependsOn).toEqual([]);
    expect(queue[0]?.waitsFor).toEqual([]);
  });

  it('names the started task that still waits and keeps its dependency', async () => {
    const f = new WaitingCancelFixture();
    const first = f.newTask('First').id;
    const second = await f.waiter('Second', first);

    const report = await f.h.app.cancel(first, { source: 'cli' });

    expect(report.steps.find(step => step.step === 'queue')).toEqual({
      step: 'queue',
      outcome: 'done',
      detail:
        'no queued task waits for it; ' +
        'T-002 still waits for it; run `fac queue after T-002 T-001 --remove` to let it continue',
    });

    expect(f.h.task(second)).toMatchObject({ status: 'awaiting_tasks', dependsOn: [first] });
    expect(f.h.app.getTask(second).needsYou).toBe(true);
  });

  it('names queued and started dependents in one detail', async () => {
    const f = new WaitingCancelFixture();
    const first = f.newTask('First').id;
    await f.waiter('Second', first);
    f.newTask('Third', [first]);
    await f.waiter('Fourth', first);

    const report = await f.h.app.cancel(first, { source: 'cli' });

    expect(report.steps.find(step => step.step === 'queue')?.detail).toBe(
      'removed from the dependencies of T-003; ' +
        'T-002 still waits for it; run `fac queue after T-002 T-001 --remove` to let it continue; ' +
        'T-004 still waits for it; run `fac queue after T-004 T-001 --remove` to let it continue'
    );
  });

  it('closes the open PR with a comment and deletes the remote branch', async () => {
    const f = new CancelFixture({ gh: { prNumber: 23 } });
    const task = f.newTask();
    f.pushBranch(task);

    const report = await f.h.app.cancel(task.id, { source: 'cli', reason: 'dup of T-010' });

    expect(f.prCloseCalls()).toEqual(['pr close 23 --comment Cancelled in fac: dup of T-010']);
    expect(f.remoteBranch(task)).toBe('');
    expect(outcomes(report)).toMatchObject({ 'pull-request': 'done', 'remote-branch': 'done' });
  });

  it('deletes the remote branch without a close call when there is no PR', async () => {
    const f = new CancelFixture();
    const task = f.newTask();
    f.pushBranch(task);

    await f.h.app.cancel(task.id, { source: 'cli' });

    expect(f.prCloseCalls()).toEqual([]);
    expect(f.remoteBranch(task)).toBe('');
  });

  it.each(['MERGED', 'CLOSED'] as const)('skips the close when the PR is %s and exits clean', async state => {
    const f = new CancelFixture({ gh: { prNumber: 23, prState: state } });
    const task = f.newTask();
    f.pushBranch(task);

    const report = await f.h.app.cancel(task.id, { source: 'cli' });

    expect(f.prCloseCalls()).toEqual([]);
    expect(report.failed).toBe(false);

    expect(report.steps.find(step => step.step === 'pull-request')).toEqual({
      step: 'pull-request',
      outcome: 'skipped',
      detail: `PR #23 is already ${state.toLowerCase()}`,
    });

    expect(f.remoteBranch(task)).toBe('');
  });

  it('reports a failed lookup and still deletes the remote branch', async () => {
    const f = new CancelFixture({ gh: { prNumber: 23, failPrView: true } });
    const task = f.newTask();
    f.pushBranch(task);

    const report = await f.h.app.cancel(task.id, { source: 'cli' });

    expect(report.steps.find(step => step.step === 'pull-request')).toEqual({
      step: 'pull-request',
      outcome: 'failed',
      detail: `gh pr view ${task.branch} failed: could not view`,
    });

    expect(outcomes(report)['remote-branch']).toBe('done');
    expect(report.failed).toBe(true);
    expect(f.prCloseCalls()).toEqual([]);
    expect(f.remoteBranch(task)).toBe('');
    expect(f.h.task(task.id).status).toBe('cancelled');
  });

  it('refuses a done task and changes nothing', async () => {
    const f = new CancelFixture();
    const task = f.newTask();
    f.h.setStatus(task.id, 'done');

    const cancelling = f.h.app.cancel(task.id, { source: 'cli' });

    await expect(cancelling).rejects.toThrow(FactoryError);
    await expect(cancelling).rejects.toThrow(`Cannot cancel ${task.id}: it is done.`);
    expect(f.h.task(task.id).status).toBe('done');
    expect(f.h.worktreeExists(task)).toBe(true);
    expect(f.localBranch(task)).not.toBe('');
    expect(f.h.app.inboxEvents(task.id)).toEqual([]);
  });

  it('succeeds again on a cancelled task and retries the step that failed', async () => {
    const f = new CancelFixture({ gh: { prNumber: 23, failPrClose: true } });
    const task = f.newTask();

    const first = await f.h.app.cancel(task.id, { source: 'cli' });
    f.gh.update({ prNumber: 23 });
    const second = await f.h.app.cancel(task.id, { source: 'cli' });

    expect(first.failed).toBe(true);
    expect(outcomes(first)['pull-request']).toBe('failed');
    expect(f.h.task(task.id).status).toBe('cancelled');
    expect(second.failed).toBe(false);

    expect(outcomes(second)).toMatchObject({
      status: 'skipped',
      worktree: 'skipped',
      branch: 'skipped',
      'pull-request': 'done',
    });

    expect(f.prCloseCalls()).toHaveLength(2);
    expect(f.h.app.inboxEvents(task.id)).toHaveLength(1);
  });
});

describe('FactoryApp.previewCancel', () => {
  it('names the worktree, the branch and the open PR', async () => {
    const f = new CancelFixture({ gh: { prNumber: 23 } });
    const task = f.newTask();

    expect(await f.h.app.previewCancel(task.id)).toEqual({
      taskId: task.id,
      worktree: true,
      branch: true,
      pullRequest: 23,
    });
  });

  it('leaves out a PR that is no longer open', async () => {
    const f = new CancelFixture({ gh: { prNumber: 23, prState: 'MERGED' } });
    const task = f.newTask();

    expect(await f.h.app.previewCancel(task.id)).toEqual({ taskId: task.id, worktree: true, branch: true });
  });

  it('leaves out the PR when the lookup fails', async () => {
    const f = new CancelFixture({ gh: { prNumber: 23, failPrView: true } });
    f.h.repo.addBareOrigin();
    const task = f.newTask();

    expect(await f.h.app.previewCancel(task.id)).toStrictEqual({ taskId: task.id, worktree: true, branch: true });
  });

  it.each(['done', 'split'] as const)('refuses a %s task, as cancel does', async status => {
    const f = new CancelFixture();
    const task = f.newTask();
    f.h.setStatus(task.id, status);
    const refusal = `Cannot cancel ${task.id}: it is ${status}.`;

    await expect(f.h.app.previewCancel(task.id)).rejects.toThrow(refusal);
    await expect(f.h.app.cancel(task.id, { source: 'cli' })).rejects.toThrow(refusal);
  });
});

describe('FactoryApp.deleteTask', () => {
  it.each(['cancelled', 'done'] as const)('removes the folder of a %s task', status => {
    const f = new CancelFixture();
    const task = f.newTask();
    f.finish(task.id, status);

    f.h.app.deleteTask(task.id);

    expect(fs.existsSync(f.h.repo.paths.taskDir(task.id))).toBe(false);
  });

  it('reports the local branch it keeps', () => {
    const f = new CancelFixture();
    const task = f.newTask();
    f.finish(task.id, 'done');

    expect(f.h.app.deleteTask(task.id)).toEqual({ keptBranch: task.branch });
    expect(f.localBranch(task)).toContain(task.branch);
  });

  it('reports no kept branch once cancel removed it', async () => {
    const f = new CancelFixture();
    const task = f.newTask();
    await f.h.app.cancel(task.id, { source: 'cli' });

    expect(f.h.app.deleteTask(task.id)).toEqual({ keptBranch: undefined });
  });

  it('drops a deleted done task from the dependencies of queued tasks', () => {
    const f = new CancelFixture();
    const first = f.newTask('First');
    const second = f.newTask('Second', [first.id]);
    f.finish(first.id, 'done');

    f.h.app.deleteTask(first.id);

    expect(f.h.task(second.id).dependsOn).toEqual([]);
    expect(f.h.app.queue()[0]?.waitsFor).toEqual([]);
  });

  it('drops a deleted done task from every open dependent, started or not', () => {
    const f = new CancelFixture();
    const first = f.newTask('First').id;
    const queued = f.newTask('Queued', [first]).id;
    const paused = f.newTask('Paused', [first]).id;
    const driven = f.newTask('Driven', [first]).id;
    f.h.setStatus(paused, 'paused');
    f.finish(first, 'done');
    const lock = f.h.store.acquireLock(driven);

    f.h.app.deleteTask(first);
    lock?.release();

    expect([queued, paused, driven].map(id => f.h.task(id).dependsOn)).toEqual([[], [], []]);
  });

  it.each([
    ['cancelled', 'cancel'],
    ['done', 'clean'],
  ] as const)('refuses a %s task whose worktree is left and names fac %s', (status, command) => {
    const f = new CancelFixture();
    const first = f.newTask('First');
    const second = f.newTask('Second', [first.id]);
    f.h.setStatus(first.id, status);

    const deleting = () => f.h.app.deleteTask(first.id);

    expect(deleting).toThrow(FactoryError);

    expect(deleting).toThrow(
      `Cannot delete ${first.id}: its worktree ${first.worktree} still exists; run \`fac ${command} ${first.id}\` first.`
    );

    expect(fs.existsSync(f.h.repo.paths.taskDir(first.id))).toBe(true);
    expect(f.h.worktreeExists(first)).toBe(true);
    expect(f.h.task(second.id).dependsOn).toEqual([first.id]);
  });

  it('refuses a cancelled task until no started task waits for it', async () => {
    const f = new WaitingCancelFixture();
    const first = f.newTask('First').id;
    const second = await f.waiter('Second', first);
    await f.h.app.cancel(first, { source: 'cli' });

    expect(() => f.h.app.deleteTask(first)).toThrow(
      new FactoryError('T-002 still waits for T-001; run `fac queue after T-002 T-001 --remove` first.')
    );

    expect(fs.existsSync(f.h.repo.paths.taskDir(first))).toBe(true);
    expect(f.h.task(second).dependsOn).toEqual([first]);

    f.h.app.removeDependency(second, first);
    f.h.app.deleteTask(first);

    expect(fs.existsSync(f.h.repo.paths.taskDir(first))).toBe(false);
  });

  it('frees the id for a new task once the named command removed the worktree', async () => {
    const f = new CancelFixture();
    const task = f.newTask();
    f.h.setStatus(task.id, 'cancelled');
    await f.h.app.cancel(task.id, { source: 'cli' });

    f.h.app.deleteTask(task.id);
    const next = f.newTask('Next');

    expect(next.id).toBe(task.id);
    expect(f.h.worktreeExists(next)).toBe(true);
  });

  it('refuses a paused task and keeps its folder', () => {
    const f = new CancelFixture();
    const task = f.newTask();
    f.h.setStatus(task.id, 'paused');

    expect(() => f.h.app.deleteTask(task.id)).toThrow(FactoryError);
    expect(() => f.h.app.deleteTask(task.id)).toThrow(`Cannot delete ${task.id}: it is paused`);
    expect(fs.existsSync(f.h.repo.paths.taskDir(task.id))).toBe(true);
  });
});
