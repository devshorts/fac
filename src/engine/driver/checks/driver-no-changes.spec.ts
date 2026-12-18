import { describe, expect, it, onTestFinished } from 'vitest';

import type { TaskState } from '../../../tasks/task-state.js';

import { DriverHarness } from '../../../testing/driver-harness.js';
import { NoChangeFixture } from '../../../testing/no-change-fixture.js';
import { TastingWorkflow } from '../../../testing/tasting-workflow.js';

const NOTE = 'no change needed (planner at plan): works as designed';
const SKIPPED_TO_CLEANUP = ['plan persona', 'build skipped', 'pr skipped', 'cleanup cleanup'];

describe('a persona that ends with NO_CHANGES: YES', () => {
  it('ends the task as done past its human gate and removes the worktree and branch', async () => {
    const f = new NoChangeFixture();
    f.planNeedsNoChange();
    const task = f.h.newTask();

    const done = await f.h.drive(task.id);

    expect(done).toMatchObject({ status: 'done', note: NOTE });
    expect(f.runKinds(done)).toEqual(SKIPPED_TO_CLEANUP);
    expect(done.runs.find(run => run.stage === 'build')?.skipReason).toBe('no change is needed');
    expect(f.h.worktreeExists(task)).toBe(false);
    expect(f.localBranch(task)).toBe('');
    expect(f.h.taskFile(task.id, 'plan.md')).toBe('# No change');
  });

  it('pushes nothing and opens no pull request', async () => {
    const f = new NoChangeFixture();
    f.h.repo.addBareOrigin();
    f.planNeedsNoChange();
    const task = f.h.newTask();

    const done = await f.h.drive(task.id);

    expect(done.status).toBe('done');
    expect(f.h.repo.originGit('branch', '--list', task.branch)).toBe('');
    expect(f.h.taskFile(task.id, 'pr.txt')).toBeUndefined();
    expect(f.gh.calls()).toEqual([]);
  });

  it.each(['CLOSED', 'MERGED'] as const)('ends a task whose pull request is %s', async prState => {
    const f = new NoChangeFixture({ gh: { prNumber: 23, prState } });
    const task = f.h.newTask();
    f.pushBranch(task);
    f.planNeedsNoChange();

    const done = await f.h.drive(task.id);

    expect(done).toMatchObject({ status: 'done', note: NOTE });
    expect(f.gh.calls().filter(call => !call.startsWith('pr view'))).toEqual([]);
  });

  it('ignores the files it did not write and names a missing reason', async () => {
    const f = new NoChangeFixture();
    f.h.runner.enqueue({ turns: [{ text: 'NO_CHANGES: YES' }] });

    const done = await f.h.drive(f.h.newTask().id);

    expect(done).toMatchObject({ status: 'done', note: 'no change needed (planner at plan): no reason given' });
  });

  it('runs no further setup or base refresh, also when origin has moved', async () => {
    const f = new NoChangeFixture({ setup: 'echo ran >> "$FAC_TASK_DIR/setup.log"' });
    f.h.repo.addBareOrigin();
    const task = f.h.newTask();

    f.planNeedsNoChange(() => {
      f.h.repo.advanceOriginMain({ files: { 'other.txt': 'other\n' }, message: 'other task' });
    });

    const done = await f.h.drive(task.id);

    expect(done).toMatchObject({ status: 'done', baseRef: task.baseRef });
    expect(f.h.taskFile(task.id, 'setup.log')).toBe('ran\n');
  });

  it('ends a task whose base moved to a commit that local main lacks', async () => {
    const f = new NoChangeFixture();
    f.h.repo.addBareOrigin();
    const task = f.h.newTask();
    f.h.repo.advanceOriginMain({ files: { 'other.txt': 'other\n' }, message: 'other task' });
    f.planNeedsNoChange();

    const done = await f.h.drive(task.id);

    expect(done.status).toBe('done');
    expect(done.baseRef).not.toBe(task.baseRef);
    expect(f.localBranch(task)).toBe('');
  });

  it('ends a task whose setup left only ignored files', async () => {
    const f = new NoChangeFixture({
      setup: 'echo deps >> "$(git rev-parse --git-path info/exclude)"; echo x > deps',
    });

    f.planNeedsNoChange();
    const task = f.h.newTask();

    const done = await f.h.drive(task.id);

    expect(done.status).toBe('done');
    expect(f.h.worktreeExists(task)).toBe(false);
  });

  it('runs a cleanup stage that the task size would skip', async () => {
    const f = new NoChangeFixture({
      cleanup: { name: 'cleanup', description: 'Clean up', action: 'cleanup', sizes: ['large'] },
    });

    f.planNeedsNoChange();
    const task = f.h.newTask('Add login', 'small');

    const done = await f.h.drive(task.id);

    expect(f.runKinds(done)).toEqual(SKIPPED_TO_CLEANUP);
    expect(f.h.worktreeExists(task)).toBe(false);
  });

  it('keeps the worktree and branch in a workflow without a cleanup stage', async () => {
    const f = new NoChangeFixture({ cleanup: undefined });
    f.planNeedsNoChange();
    const task = f.h.newTask();

    const done = await f.h.drive(task.id);

    expect(done).toMatchObject({ status: 'done', note: NOTE });
    expect(f.h.worktreeExists(task)).toBe(true);
    expect(f.localBranch(task)).not.toBe('');
  });
});

describe('a task that needs no change and has an open dependency', () => {
  /** A new task that depends on one that is not done, in a workflow whose pr stage waits for dependencies. */
  function dependent(): { f: NoChangeFixture; task: TaskState } {
    const f = new NoChangeFixture({ prWaits: true });
    const dependency = f.h.newTask('Dependency');
    const task = f.h.newTask();
    f.h.app.addDependency(task.id, dependency.id);

    return { f, task };
  }

  it('ends by NO_CHANGES without the wait', async () => {
    const { f, task } = dependent();
    f.planNeedsNoChange();

    const done = await f.h.drive(task.id);

    expect(done).toMatchObject({ status: 'done', note: NOTE });
    expect(f.runKinds(done)).toEqual(SKIPPED_TO_CLEANUP);
    expect(f.h.worktreeExists(task)).toBe(false);
    expect(f.localBranch(task)).toBe('');
  });

  it('ends by fac done once the wait is paused', async () => {
    const { f, task } = dependent();
    f.h.runner.enqueue({ turns: [{ text: 'Planned.', files: { 'plan.md': '# Plan' } }] });
    await f.h.drive(task.id);
    f.h.app.approve(task.id, 'cli');
    expect(await f.h.drive(task.id)).toMatchObject({ stage: 'pr', status: 'awaiting_tasks' });
    f.h.app.pause(task.id, { source: 'cli' });
    await f.h.drive(task.id);

    await f.h.app.done(task.id, { source: 'cli', reason: 'works as designed' });
    const done = await f.h.drive(task.id);

    expect(done).toMatchObject({ status: 'done', note: 'no change needed (cli at pr): works as designed' });
    expect(f.h.worktreeExists(task)).toBe(false);
    expect(f.localBranch(task)).toBe('');
  });
});

describe('a NO_CHANGES signal on a task that holds work', () => {
  it.each([
    {
      name: 'an open pull request',
      prepare: (f: NoChangeFixture) => {
        const task = f.h.newTask();
        f.pushBranch(task);

        return task;
      },
      problem: 'T-001 has an open pull request, #23; merge it, or run `fac cancel T-001`',
    },
    {
      name: 'a commit',
      prepare: (f: NoChangeFixture) => {
        const task = f.h.newTask();
        f.h.commitInWorktree(task, { files: { 'a.txt': 'a\n' }, message: 'work' });

        return task;
      },
      problem: 'T-001 has commits on factory/T-001-add-login; merge them, or run `fac cancel T-001` to discard them',
    },
    {
      name: 'an untracked file',
      prepare: (f: NoChangeFixture) => {
        const task = f.h.newTask();
        f.writeInWorktree(task, 'a.txt');

        return task;
      },
      problem:
        'T-001 has uncommitted changes in .factory/worktrees/T-001; commit and merge them, or run `fac cancel T-001` to discard them',
    },
  ])('blocks at the signalling stage, again after a resume: $name', async ({ prepare, problem }) => {
    const f = new NoChangeFixture({ gh: { prNumber: 23 } });
    const task = prepare(f);
    const refused = { status: 'blocked', stage: 'plan', note: `planner reported NO_CHANGES, but ${problem}` };
    f.planNeedsNoChange();

    const blocked = await f.h.drive(task.id);

    expect(blocked).toMatchObject(refused);
    expect(blocked).not.toHaveProperty('noChanges');
    expect(f.h.worktreeExists(task)).toBe(true);
    expect(f.localBranch(task)).not.toBe('');
    expect(f.gh.calls().filter(call => !call.startsWith('pr view'))).toEqual([]);

    f.planNeedsNoChange();
    f.h.app.resume(task.id);

    expect(await f.h.drive(task.id)).toMatchObject(refused);
  });

  it('blocks when the pull request lookup fails', async () => {
    const f = new NoChangeFixture({ gh: { failPrView: 'could not connect' } });
    const task = f.h.newTask();
    f.pushBranch(task);
    f.planNeedsNoChange();

    const blocked = await f.h.drive(task.id);

    expect(blocked.status).toBe('blocked');

    expect(blocked.note).toMatch(
      /^planner reported NO_CHANGES, but fac could not check T-001 for an open pull request: .*could not connect; resume the task to try again$/
    );
  });

  it('keeps a commit made after the task began to end', async () => {
    const f = new NoChangeFixture();
    const task = f.h.newTask();
    const noChanges = { by: 'planner', stage: 'plan', reason: 'works as designed' };
    f.h.store.save({ ...f.h.task(task.id), stage: 'cleanup', noChanges });
    f.h.commitInWorktree(task, { files: { 'a.txt': 'a\n' }, message: 'work' });

    const blocked = await f.h.drive(task.id);

    expect(blocked).toMatchObject({ status: 'blocked', stage: 'cleanup' });
    expect(blocked.note).toContain('T-001 has commits on factory/T-001-add-login');
    expect(f.h.worktreeExists(task)).toBe(true);
    expect(f.localBranch(task)).not.toBe('');
  });

  it('deletes the branch when the worktree folder is already gone', async () => {
    const f = new NoChangeFixture();
    const task = f.h.newTask();
    const noChanges = { by: 'planner', stage: 'plan', reason: 'works as designed' };
    f.h.store.save({ ...f.h.task(task.id), stage: 'cleanup', noChanges });
    f.h.app.clean(task.id, { force: false });

    const done = await f.h.drive(task.id);

    expect(done.status).toBe('done');
    expect(f.localBranch(task)).toBe('');
  });
});

describe('NO_CHANGES beside another result', () => {
  it('loses to VERDICT: FAIL and wins over a missing verdict', async () => {
    const h = DriverHarness.create({
      workflow: {
        stages: [
          { name: 'build', description: 'Build', run: 'true' },
          { name: 'review', description: 'Review', persona: 'reviewer', onFail: 'build' },
          { name: 'cleanup', description: 'Clean up', action: 'cleanup' },
        ],
      },
      personas: [{ name: 'reviewer', description: 'Reviews', prompt: 'Review.', verdict: true }],
    });

    onTestFinished(() => h.dispose());

    h.runner.enqueue(
      { turns: [{ text: 'VERDICT: FAIL\nNO_CHANGES: YES fixed already' }] },
      { turns: [{ text: 'NO_CHANGES: YES fixed already' }] }
    );

    const done = await h.drive(h.newTask().id);

    expect(done).toMatchObject({
      status: 'done',
      loops: { review: 1 },
      note: 'no change needed (reviewer at review): fixed already',
    });

    expect(done.runs.map(run => run.stage)).toEqual(['build', 'review', 'build', 'review', 'cleanup']);
  });

  it('wins over a pass of another persona in the round', async () => {
    const h = TastingWorkflow.harness();
    const signals = ['NO_CHANGES: YES fine as it is'];
    h.runner.enqueue(TastingWorkflow.cook());

    h.runner.enqueue(
      TastingWorkflow.taste('salt', { signals }),
      TastingWorkflow.taste('heat'),
      TastingWorkflow.taste('sour')
    );

    const done = await h.drive(h.newTask().id);

    expect(TastingWorkflow.tasters(done)).toEqual(['salt', 'heat', 'sour']);
    expect(done.noChanges).toEqual({ by: 'salt', stage: 'taste', reason: 'fine as it is' });
  });
});
