import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

import { BrokenGitSetup } from '../testing/broken-git-setup.js';
import { StackedTasks } from '../testing/stacked-tasks.js';

function headAbove(stacked: StackedTasks): string {
  return stacked.h.worktreeGit(stacked.above, 'rev-parse', 'HEAD');
}

function expectNoRebaseInProgress(stacked: StackedTasks): void {
  const { h, above } = stacked;
  const gitPath = (name: string) => h.worktreeGit(above, 'rev-parse', '--path-format=absolute', '--git-path', name);

  expect(['rebase-merge', 'rebase-apply'].filter(name => fs.existsSync(gitPath(name)))).toEqual([]);
  expect(h.worktreeGit(above, 'branch', '--show-current')).toBe(above.branch);
  expect(h.worktreeGit(above, 'status', '--porcelain')).toBe('');
}

describe('StackRefresher before the first stage', () => {
  it('starts the first stage on the pushed branch below', async () => {
    const stacked = await StackedTasks.create();
    const { h, below } = stacked;
    const pushed = stacked.originHead(below);
    h.commitInWorktree(below, { files: { 'draft.txt': 'draft\n' }, message: 'not pushed' });

    const gated = await h.drive(stacked.above.id);

    expect(gated).toMatchObject({
      status: 'awaiting_gate',
      baseRef: pushed,
      stack: { taskId: below.id, branch: below.branch, landed: false },
    });

    expect(stacked.lastBase(gated)).toEqual({ head: pushed, baseRef: pushed, baseBranch: below.branch });
    expect(h.taskFile(gated.id, 'driver.log')).toContain(`to ${pushed} (origin/${below.branch})`);
  });

  it('starts on the branch below when the task was cut from a newer main', async () => {
    const stacked = await StackedTasks.create();
    const { h, below } = stacked;
    h.repo.writeFile('newer.txt', 'newer\n');
    h.repo.commitAll('newer main');
    const late = stacked.newPart('Add the late page', { parent: below.parent ?? '', after: [below.id] });

    const gated = await h.drive(late);

    expect(h.worktreeGit(gated, 'rev-parse', 'HEAD')).toBe(stacked.originHead(below));
    expect(gated.baseRef).toBe(stacked.originHead(below));
  });

  it('leaves a split task without a sibling dependency on main', async () => {
    const stacked = await StackedTasks.create();
    const { h, below } = stacked;
    const alone = stacked.newPart('Add docs', { parent: below.parent ?? '', after: [] });

    const gated = await h.drive(alone);

    expect(gated).not.toHaveProperty('stack');
    expect(stacked.lastBase(gated)).toMatchObject({ head: h.repo.git('rev-parse', 'main'), baseBranch: 'main' });
  });

  it('keeps a branch that has work of its own on main', async () => {
    const stacked = await StackedTasks.create();
    const { h } = stacked;
    h.commitInWorktree(stacked.above, { files: { 'page.txt': 'page\n' }, message: 'add page' });
    const head = headAbove(stacked);

    const gated = await h.drive(stacked.above.id);

    expect(gated).not.toHaveProperty('stack');
    expect(headAbove(stacked)).toBe(head);
  });

  it('waits for the task below when its branch is gone from origin, and starts once that task is done', async () => {
    const stacked = await StackedTasks.create();
    const { h, below } = stacked;
    h.repo.originGit('update-ref', '-d', `refs/heads/${below.branch}`);

    const waiting = await h.drive(stacked.above.id);

    expect(waiting.status).toBe('awaiting_tasks');
    expect(waiting.runs).toEqual([]);

    h.repo.advanceOriginMain({ files: { 'api.txt': 'api\n' }, message: 'add api (#1)' });
    const merged = h.repo.originGit('rev-parse', 'main');
    h.store.save({ ...below, status: 'done' });

    expect(await h.drive(waiting.id)).toMatchObject({ status: 'awaiting_gate', baseRef: merged });
  });

  it('blocks when the first fetch fails, and starts on the branch below after a resume', async () => {
    const stacked = await StackedTasks.create();
    const { h, above, below } = stacked;
    const origin = h.repo.git('remote', 'get-url', 'origin');
    const head = headAbove(stacked);
    h.repo.git('remote', 'set-url', 'origin', `${origin}-missing`);

    const blocked = await h.drive(above.id);

    expect(blocked).toMatchObject({ status: 'blocked', runs: [] });
    expect(blocked.note).toContain(`could not move ${above.branch} to origin/${below.branch}: fetch of`);
    expect(blocked).not.toHaveProperty('stack');
    expect(headAbove(stacked)).toBe(head);

    h.repo.git('remote', 'set-url', 'origin', origin);
    h.app.resume(above.id);

    expect(await h.drive(above.id)).toMatchObject({
      status: 'awaiting_gate',
      baseRef: stacked.originHead(below),
      stack: { taskId: below.id },
    });
  });
});

describe('StackRefresher when the branch below changes', () => {
  it('follows new commits and runs setup again', async () => {
    const stacked = await StackedTasks.create();
    await stacked.buildAbove();
    const pushed = stacked.pushBelow({ 'more.txt': 'more\n' });

    const moved = await stacked.nextStage(stacked.above.id);

    expect(moved).toMatchObject({ baseRef: pushed, stack: { landed: false }, setupDone: true });
    expect(stacked.subjectsAbove(pushed)).toEqual(['add page']);
    expect(stacked.setupRuns(moved)).toBe(2);
  });

  it('does not run setup again when nothing changed', async () => {
    const stacked = await StackedTasks.create();
    await stacked.buildAbove();

    const landed = await stacked.nextStage(stacked.above.id);

    expect(stacked.setupRuns(landed)).toBe(1);
  });

  it('follows a force-push that rewrites the branch', async () => {
    const stacked = await StackedTasks.create();
    await stacked.buildAbove();
    stacked.h.worktreeGit(stacked.below, 'commit', '-q', '--amend', '-m', 'add api, reworded');
    const pushed = stacked.pushBelowHead();

    const moved = await stacked.nextStage(stacked.above.id);

    expect(moved.baseRef).toBe(pushed);
    expect(stacked.subjectsAbove(pushed)).toEqual(['add page']);
    expect(stacked.subjectsAbove('main')).toEqual(['add page', 'add api, reworded']);
  });

  it('drops a commit that a force-push removed', async () => {
    const stacked = await StackedTasks.create();
    const first = stacked.originHead(stacked.below);
    stacked.pushBelow({ 'more.txt': 'more\n' });
    await stacked.buildAbove();
    stacked.h.repo.originGit('update-ref', `refs/heads/${stacked.below.branch}`, first);

    const moved = await stacked.nextStage(stacked.above.id);

    expect(moved.baseRef).toBe(first);
    expect(stacked.subjectsAbove('main')).toEqual(['add page', 'add api']);
  });
});

describe('StackRefresher once the task below is done', () => {
  it('moves to main without repeating commits', async () => {
    const stacked = await StackedTasks.create();
    stacked.pushBelow({ 'api.txt': 'api\nsecond line\n' });
    await stacked.buildAbove({ files: { 'api.txt': 'api\nsecond line, edited\n' }, message: 'edit api' });
    const merged = stacked.squashMergeBelow();

    const moved = await stacked.nextStage(stacked.above.id);

    expect(moved.baseRef).toBe(merged);
    expect(moved).not.toHaveProperty('stack');
    expect(stacked.subjectsAbove(merged)).toEqual(['edit api']);
    expect(stacked.lastBase(moved)).toEqual({ head: headAbove(stacked), baseRef: merged, baseBranch: 'main' });
  });

  it('moves correctly after the stage itself rebased', async () => {
    const stacked = await StackedTasks.create();
    const { h, below } = stacked;
    await stacked.buildAbove();
    stacked.pushBelow({ 'api.txt': 'api\nsecond line\n' });
    h.worktreeGit(stacked.above, 'rebase', '-q', `origin/${below.branch}`);
    const merged = stacked.squashMergeBelow();

    const moved = await stacked.nextStage(stacked.above.id);

    expect(moved.baseRef).toBe(merged);
    expect(stacked.subjectsAbove(merged)).toEqual(['add page']);
  });

  it('moves to main when the dependency is removed and main has not moved', async () => {
    const stacked = await StackedTasks.create();
    const { h, below } = stacked;
    await stacked.buildAbove();
    const main = h.repo.originGit('rev-parse', 'main');
    h.app.removeDependency(stacked.above.id, below.id);

    const moved = await stacked.nextStage(stacked.above.id);

    expect(moved.baseRef).toBe(main);
    expect(moved).not.toHaveProperty('stack');
    expect(h.worktreeGit(stacked.above, 'log', '--format=%s', 'origin/main..HEAD')).toBe('add page');
  });

  it('keeps the branch on a conflict and counts the stack as landed', async () => {
    const stacked = await StackedTasks.create();
    const { h } = stacked;
    await stacked.buildAbove({ files: { 'README.md': 'above\n' }, message: 'edit readme' });
    h.repo.advanceOriginMain({ files: { 'README.md': 'other task\n' }, message: 'other task' });
    stacked.squashMergeBelow();
    const before = stacked.above;
    const head = headAbove(stacked);

    const kept = await stacked.nextStage(before.id);

    expect(kept).toMatchObject({ baseRef: before.baseRef, stack: { landed: true } });
    expect(stacked.lastBase(kept)).toEqual({ head, baseRef: before.baseRef, baseBranch: 'main' });
    expect(stacked.setupRuns(kept)).toBe(1);
    expect(h.taskFile(before.id, 'driver.log')).toContain(`could not move ${before.branch} to origin/main`);
    expectNoRebaseInProgress(stacked);
  });
});

describe('StackRefresher and the published branch', () => {
  it('pushes the moved branch', async () => {
    const stacked = await StackedTasks.create();
    await stacked.buildAbove();
    stacked.squashMergeBelow();

    await stacked.nextStage(stacked.above.id);

    expect(stacked.originHead(stacked.above)).toBe(headAbove(stacked));
  });

  it('keeps a remote branch with commits this worktree has not seen', async () => {
    const stacked = await StackedTasks.create();
    const { h } = stacked;
    await stacked.buildAbove();
    const clone = h.repo.cloneOrigin();
    h.repo.gitIn(clone, 'checkout', '-q', stacked.above.branch);
    h.repo.commitIn(clone, { files: { 'web.txt': 'edit\n' }, message: 'edit on GitHub' });
    h.repo.gitIn(clone, 'push', '-q', 'origin', stacked.above.branch);
    const unseen = stacked.originHead(stacked.above);
    const merged = stacked.squashMergeBelow();

    const moved = await stacked.nextStage(stacked.above.id);

    expect(moved.baseRef).toBe(merged);
    expect(stacked.originHead(stacked.above)).toBe(unseen);
  });

  it('undoes the move when a hook rejects the push', async () => {
    const stacked = await StackedTasks.create();
    await stacked.buildAbove();
    stacked.squashMergeBelow();
    const head = headAbove(stacked);
    new BrokenGitSetup(stacked.h.repo).rejectHook('pre-push', 'no pushes today');

    const kept = await stacked.nextStage(stacked.above.id);

    expect(kept.stack?.landed).toBe(true);
    expect(headAbove(stacked)).toBe(head);
    expect(stacked.originHead(stacked.above)).toBe(head);
    expect(stacked.h.taskFile(kept.id, 'driver.log')).toContain('no pushes today');
    expectNoRebaseInProgress(stacked);
  });
});
