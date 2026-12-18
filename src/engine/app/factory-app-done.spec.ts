import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it } from 'vitest';

import type { GhStubOptions } from '../../testing/gh-stub.js';

import { ENDABLE_STATUSES, type TaskState, type TaskStatus } from '../../tasks/task-state.js';
import { NoChangeFixture } from '../../testing/no-change-fixture.js';
import { FactoryError } from '../errors.js';

const INPUT = { source: 'cli', reason: 'works as designed' } as const;

/** A task that rests at build in `status`. */
function taskAt(f: NoChangeFixture, status: TaskStatus): TaskState {
  const task = { ...f.h.newTask(), stage: 'build', status };
  f.h.store.save(task);

  return task;
}

/** The message `done` refuses the task with, and what it left behind. */
async function refusal(f: NoChangeFixture, task: TaskState) {
  const before = f.h.task(task.id);

  const error: unknown = await f.h.app.done(task.id, INPUT).then(
    () => undefined,
    (reason: unknown) => reason
  );

  return {
    message: error instanceof FactoryError ? error.message : undefined,
    unchanged: isDeepStrictEqual(f.h.task(task.id), before),
    events: f.h.app.inboxEvents(task.id),
    started: f.h.starter.started,
  };
}

function refusedWith(message: unknown) {
  return { message, unchanged: true, events: [], started: [] };
}

describe('FactoryApp.done', () => {
  it.each(ENDABLE_STATUSES)('ends a task that is %s and removes its worktree and branch', async status => {
    const f = new NoChangeFixture();
    const task = taskAt(f, status);

    await f.h.app.done(task.id, INPUT);

    expect(f.h.starter.started).toEqual([task.id]);

    const done = await f.h.drive(task.id);

    expect(done).toMatchObject({ status: 'done', note: 'no change needed (cli at build): works as designed' });
    expect(done.runs.at(-1)).toMatchObject({ kind: 'cleanup', exitCode: 0 });
    expect(f.h.worktreeExists(task)).toBe(false);
    expect(f.localBranch(task)).toBe('');
  });

  it('records the source and the reason on one line', async () => {
    const f = new NoChangeFixture();
    const task = taskAt(f, 'awaiting_gate');

    await f.h.app.done(task.id, { source: 'skill', reason: ' works\n  as designed ' });

    expect(f.h.app.decisionLog(task.id)).toEqual([
      expect.objectContaining({ kind: 'done', source: 'skill', reason: 'works as designed' }),
    ]);
  });

  it('refuses a blank reason', async () => {
    const f = new NoChangeFixture();
    const task = taskAt(f, 'paused');

    await expect(f.h.app.done(task.id, { source: 'cli', reason: ' \n' })).rejects.toThrow(
      'Give a reason, e.g. fac done T-001 --reason "works as designed"'
    );

    expect(f.h.app.inboxEvents(task.id)).toEqual([]);
  });

  it('refuses a task whose driver is alive', async () => {
    const f = new NoChangeFixture();
    const task = taskAt(f, 'awaiting_gate');
    f.h.lock(task.id);

    expect(await refusal(f, task)).toEqual(
      refusedWith('T-001 has a running driver; run `fac pause T-001` or `fac stop T-001` first')
    );
  });

  it.each([
    ['ready', 'Cannot end T-001: it is ready; run `fac pause T-001` or `fac stop T-001` first'],
    ['running', 'Cannot end T-001: it is running; run `fac pause T-001` or `fac stop T-001` first'],
    ['awaiting_tasks', 'Cannot end T-001: it is awaiting_tasks; run `fac pause T-001` or `fac stop T-001` first'],
    ['done', 'Cannot end T-001: it is done.'],
    ['cancelled', 'Cannot end T-001: it is cancelled.'],
  ] as const)('refuses a task that is %s', async (status, message) => {
    const f = new NoChangeFixture();

    expect(await refusal(f, taskAt(f, status))).toEqual(refusedWith(message));
  });
});

describe('FactoryApp.done on a task that may hold work', () => {
  /** A blocked task whose branch is on origin. */
  function pushed(gh: GhStubOptions): { f: NoChangeFixture; task: TaskState } {
    const f = new NoChangeFixture({ gh });
    const task = taskAt(f, 'blocked');
    f.pushBranch(task);

    return { f, task };
  }

  it('refuses an open pull request', async () => {
    const { f, task } = pushed({ prNumber: 23 });

    expect(await refusal(f, task)).toEqual(
      refusedWith('T-001 has an open pull request, #23; merge it, or run `fac cancel T-001`')
    );
  });

  it('accepts a closed pull request', async () => {
    const { f, task } = pushed({ prNumber: 23, prState: 'CLOSED' });

    await f.h.app.done(task.id, INPUT);

    expect((await f.h.drive(task.id)).status).toBe('done');
  });

  it('refuses when it cannot look the pull request up', async () => {
    const { f, task } = pushed({ failPrView: 'could not connect' });

    expect(await refusal(f, task)).toEqual(
      refusedWith(
        expect.stringMatching(
          /^fac could not check T-001 for an open pull request: .*could not connect; run the same command again to retry$/
        )
      )
    );
  });

  it('refuses commits', async () => {
    const f = new NoChangeFixture();
    const task = taskAt(f, 'blocked');
    f.h.commitInWorktree(task, { files: { 'a.txt': 'a\n' }, message: 'work' });

    expect(await refusal(f, task)).toEqual(
      refusedWith('T-001 has commits on factory/T-001-add-login; merge them, or run `fac cancel T-001` to discard them')
    );
  });

  it('accepts commits that origin main already has', async () => {
    const f = new NoChangeFixture();
    f.h.repo.addBareOrigin();
    const task = taskAt(f, 'blocked');
    f.h.commitInWorktree(task, { files: { 'a.txt': 'a\n' }, message: 'work' });
    f.h.repo.git('push', '-q', 'origin', `${task.branch}:main`);

    await f.h.app.done(task.id, INPUT);

    expect((await f.h.drive(task.id)).status).toBe('done');
    expect(f.localBranch(task)).toBe('');
  });

  it('refuses uncommitted changes', async () => {
    const f = new NoChangeFixture();
    const task = taskAt(f, 'blocked');
    f.writeInWorktree(task, 'a.txt');

    expect(await refusal(f, task)).toEqual(
      refusedWith(
        'T-001 has uncommitted changes in .factory/worktrees/T-001; commit and merge them, or run `fac cancel T-001` to discard them'
      )
    );
  });
});
