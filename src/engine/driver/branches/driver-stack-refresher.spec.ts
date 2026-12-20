import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

import { processEnvironment } from '../../../env/process.environment.js';
import { CliGitService } from '../../../git/cli-git-service.js';
import { BrokenGitSetup } from '../../../testing/broken-git-setup.js';
import { FailingFetchGit } from '../../../testing/failing-fetch-git.js';
import { StackedTasks } from '../../../testing/stacked-tasks.js';
import { StackRefresher } from './driver-stack-refresher.js';

function headAbove(stacked: StackedTasks): string {
  return stacked.h.worktreeGit(stacked.above, 'rev-parse', 'HEAD');
}

/** Commits on the pushed branch above without the worktree knowing; returns the new remote head. */
function editOnGitHub(stacked: StackedTasks, files: Record<string, string>): string {
  return stacked.h.repo.advanceOriginBranch(stacked.above.branch, { files, message: 'edit on GitHub' });
}

/** A refresher over the stack's repo whose fetch of `branch` throws `error`. */
function refresherFailingFetchOf(stacked: StackedTasks, failing: { branch: string; error: Error }): StackRefresher {
  const { app, env } = stacked.h;
  const git = new FailingFetchGit(new CliGitService(processEnvironment()), failing);

  return new StackRefresher({ paths: app.paths, config: app.config, git, env });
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
    const head = headAbove(stacked);

    const landed = await stacked.nextStage(stacked.above.id);

    expect(stacked.setupRuns(landed)).toBe(1);
    expect(headAbove(stacked)).toBe(head);
    expect(stacked.h.taskFile(landed.id, 'driver.log')).not.toContain(`put ${landed.branch} on`);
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

describe('StackRefresher while the branch below stands still', () => {
  it('takes over an edit on GitHub and a later push passes', async () => {
    const stacked = await StackedTasks.create();
    const { h, below } = stacked;
    await stacked.buildAbove();
    const unseen = editOnGitHub(stacked, { 'web.txt': 'edit\n' });

    const moved = await stacked.nextStage(stacked.above.id);

    expect(headAbove(stacked)).toBe(unseen);
    expect(stacked.originHead(moved)).toBe(headAbove(stacked));
    expect(moved).toMatchObject({ baseRef: stacked.originHead(below), stack: { landed: false } });
    expect(stacked.setupRuns(moved)).toBe(2);
    expect(() => h.worktreeGit(moved, 'push', '-q', 'origin', moved.branch)).not.toThrow();
  });

  it('stays on main after GitHub rebased it before the task below is done', async () => {
    const stacked = await StackedTasks.create();
    const { h } = stacked;
    await stacked.buildAbove();
    const merged = stacked.mergeBelowOnGitHub();
    const rebased = stacked.rebaseAboveOnGitHub();

    const moved = await stacked.nextStage(stacked.above.id);

    expect(headAbove(stacked)).toBe(rebased);
    expect(stacked.originHead(moved)).toBe(rebased);
    expect(moved.baseRef).toBe(merged);
    expect(moved).not.toHaveProperty('stack');
    expect(moved.branchMoved).toBe(true);
    expect(stacked.subjectsAbove(merged)).toEqual(['add page']);

    const push = ['push', '-q', '--force-with-lease', '--force-if-includes', 'origin', moved.branch];
    expect(() => h.worktreeGit(moved, ...push)).not.toThrow();

    const next = await stacked.nextStage(stacked.above.id);

    expect(headAbove(stacked)).toBe(rebased);
    expect(next.baseRef).toBe(merged);
    expect(next).not.toHaveProperty('stack');
  });

  it('records the commits it took over and follows the branch below when the fetch of the base branch fails', async () => {
    const stacked = await StackedTasks.create();
    const { h, above, below } = stacked;
    await stacked.buildAbove();
    const belowHead = stacked.originHead(below);
    const forkPoint = h.worktreeGit(below, 'rev-parse', `${belowHead}^`);
    stacked.mergeBelowOnGitHub();
    const rebased = stacked.rebaseAboveOnGitHub();
    h.repo.originGit('update-ref', '-d', 'refs/heads/main');

    const moved = await stacked.nextStage(above.id);

    const log = h.taskFile(moved.id, 'driver.log');
    expect(log).toContain(`put ${above.branch} on ${rebased}`);
    expect(log).toContain(`could not check whether ${above.branch} is on the base branch: fetch of origin/main failed`);
    expect(log).toContain(`moved ${above.branch} from ${forkPoint} to ${belowHead}`);
    expect(moved).toMatchObject({ baseRef: belowHead, stack: { taskId: below.id, landed: false } });
    expect(moved.branchMoved).toBe(true);
    expect(stacked.subjectsAbove(belowHead)).toEqual(['add page']);
  });

  it('passes a plain error from the fetch of the base branch to the caller after taking over the commits', async () => {
    const stacked = await StackedTasks.create();
    await stacked.buildAbove();
    stacked.mergeBelowOnGitHub();
    const rebased = stacked.rebaseAboveOnGitHub();
    const refresher = refresherFailingFetchOf(stacked, { branch: 'main', error: new Error('git broke') });

    const refresh = () => refresher.refresh(stacked.above, { kind: 'follow', below: stacked.below });

    expect(refresh).toThrow(new Error('git broke'));
    expect(headAbove(stacked)).toBe(rebased);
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
    expect(moved.branchMoved).toBe(true);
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
    expect(kept.branchMoved).toBe(true);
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

  it('keeps the commits of a remote branch that this worktree has not seen', async () => {
    const stacked = await StackedTasks.create();
    await stacked.buildAbove();
    editOnGitHub(stacked, { 'web.txt': 'edit\n' });
    const merged = stacked.squashMergeBelow();

    const moved = await stacked.nextStage(stacked.above.id);

    expect(moved.baseRef).toBe(merged);
    expect(stacked.subjectsAbove(merged)).toEqual(['edit on GitHub', 'add page']);
    expect(stacked.originHead(stacked.above)).toBe(headAbove(stacked));
  });

  it('pushes nothing over remote commits that it cannot place', async () => {
    const stacked = await StackedTasks.create();
    const { h } = stacked;
    await stacked.buildAbove();
    const unseen = editOnGitHub(stacked, { 'web.txt': 'edit\n' });
    h.repo.git('update-ref', '-d', `refs/remotes/origin/${stacked.above.branch}`);
    const merged = stacked.squashMergeBelow();

    const moved = await stacked.nextStage(stacked.above.id);

    expect(moved.baseRef).toBe(merged);
    expect(stacked.subjectsAbove(merged)).toEqual(['add page']);
    expect(stacked.originHead(stacked.above)).toBe(unseen);
    expect(h.taskFile(moved.id, 'driver.log')).toContain('has commits that fac cannot place');
  });

  it('undoes the move when a hook rejects the push', async () => {
    const stacked = await StackedTasks.create();
    await stacked.buildAbove();
    stacked.squashMergeBelow();
    const head = headAbove(stacked);
    new BrokenGitSetup(stacked.h.repo).rejectHook('pre-push', 'no pushes today');

    const kept = await stacked.nextStage(stacked.above.id);

    expect(kept.stack?.landed).toBe(true);
    expect(kept.branchMoved).toBe(true);
    expect(headAbove(stacked)).toBe(head);
    expect(stacked.originHead(stacked.above)).toBe(head);
    expect(stacked.h.taskFile(kept.id, 'driver.log')).toContain('no pushes today');
    expectNoRebaseInProgress(stacked);
  });

  it('leaves a cleared branchMoved cleared when the move fails again', async () => {
    const stacked = await StackedTasks.create();
    await stacked.buildAbove();
    stacked.squashMergeBelow();
    new BrokenGitSetup(stacked.h.repo).rejectHook('pre-push', 'no pushes today');
    await stacked.nextStage(stacked.above.id);
    stacked.forgetAboveMoved();

    const kept = await stacked.nextStage(stacked.above.id);

    expect(kept.stack?.landed).toBe(true);
    expect(kept).not.toHaveProperty('branchMoved');
  });
});

describe('StackRefresher after GitHub rebased the branch', () => {
  it('takes over the rebased branch and pushes nothing', async () => {
    const stacked = await StackedTasks.create();
    await stacked.buildAbove();
    const merged = stacked.squashMergeBelow();
    const rebased = stacked.rebaseAboveOnGitHub();

    const moved = await stacked.nextStage(stacked.above.id);

    expect(headAbove(stacked)).toBe(rebased);
    expect(stacked.originHead(stacked.above)).toBe(rebased);
    expect(moved.baseRef).toBe(merged);
    expect(moved).not.toHaveProperty('stack');
    expect(moved.branchMoved).toBe(true);
    expect(stacked.setupRuns(moved)).toBe(2);
  });

  it('does not move the branch again when the base branch has newer commits', async () => {
    const stacked = await StackedTasks.create();
    await stacked.buildAbove();
    const merged = stacked.squashMergeBelow();
    const rebased = stacked.rebaseAboveOnGitHub();
    stacked.h.repo.advanceOriginMain({ files: { 'other.txt': 'other\n' }, message: 'other task' });

    const moved = await stacked.nextStage(stacked.above.id);

    expect(moved.baseRef).toBe(merged);
    expect(headAbove(stacked)).toBe(rebased);
  });

  it('puts unpushed commits on top, and a later push passes the lease', async () => {
    const stacked = await StackedTasks.create();
    const { h } = stacked;
    await stacked.buildAbove();
    h.commitInWorktree(stacked.above, { files: { 'fix.txt': 'fix\n' }, message: 'not pushed' });
    stacked.squashMergeBelow();
    const rebased = stacked.rebaseAboveOnGitHub();

    await stacked.nextStage(stacked.above.id);

    expect(stacked.subjectsAbove(rebased)).toEqual(['not pushed']);
    expect(stacked.originHead(stacked.above)).toBe(rebased);

    const push = ['push', '-q', '--force-with-lease', '--force-if-includes', 'origin', stacked.above.branch];
    h.worktreeGit(stacked.above, ...push);
    expect(stacked.originHead(stacked.above)).toBe(headAbove(stacked));
  });

  it('leaves both branches as they were when unpushed work conflicts with the remote', async () => {
    const stacked = await StackedTasks.create();
    const { h } = stacked;
    await stacked.buildAbove();
    h.commitInWorktree(stacked.above, { files: { 'page.txt': 'local\n' }, message: 'not pushed' });
    const head = headAbove(stacked);
    const unseen = editOnGitHub(stacked, { 'page.txt': 'remote\n' });
    stacked.squashMergeBelow();

    const kept = await stacked.nextStage(stacked.above.id);

    expect(kept.stack?.landed).toBe(true);
    expect(headAbove(stacked)).toBe(head);
    expect(stacked.originHead(stacked.above)).toBe(unseen);
    expectNoRebaseInProgress(stacked);
  });

  it('keeps the remote commits it took over when the move after that conflicts', async () => {
    const stacked = await StackedTasks.create();
    const { h } = stacked;
    await stacked.buildAbove({ files: { 'README.md': 'above\n' }, message: 'edit readme' });
    const unseen = editOnGitHub(stacked, { 'web.txt': 'edit\n' });
    h.repo.advanceOriginMain({ files: { 'README.md': 'other task\n' }, message: 'other task' });
    const belowHead = stacked.originHead(stacked.below);
    stacked.squashMergeBelow();

    const kept = await stacked.nextStage(stacked.above.id);

    expect(kept).toMatchObject({ baseRef: belowHead, stack: { landed: true } });
    expect(headAbove(stacked)).toBe(unseen);
    expect(stacked.setupRuns(kept)).toBe(2);
    expectNoRebaseInProgress(stacked);
  });

  it('follows a middle task that was rebased as well, without repeating its commits', async () => {
    const stacked = await StackedTasks.create();
    const { h } = stacked;
    await stacked.buildAbove();
    const middleHead = stacked.originHead(stacked.above);
    const topId = stacked.newPart('Add the export', { parent: stacked.above.parent ?? '', after: [stacked.above.id] });
    await h.drive(topId);
    h.commitInWorktree(h.task(topId), { files: { 'export.txt': 'export\n' }, message: 'add export' });
    await stacked.nextStage(topId);

    const merged = stacked.squashMergeBelow();
    stacked.rebaseAboveOnGitHub();
    stacked.rebaseOnGitHub(h.task(topId), { onto: stacked.above.branch, upstream: middleHead });
    await stacked.nextStage(stacked.above.id);
    h.worktreeGit(stacked.above, 'commit', '-q', '--amend', '-m', 'add page, reworded');
    h.worktreeGit(stacked.above, 'push', '-q', '--force', 'origin', stacked.above.branch);

    const top = await stacked.nextStage(topId);

    const subjects = h.worktreeGit(top, 'log', '--format=%s', `${merged}..HEAD`).split('\n');
    expect(subjects).toEqual(['add export', 'add page, reworded']);
    expect(top.baseRef).toBe(stacked.originHead(stacked.above));
    expect(stacked.originHead(top)).toBe(h.worktreeGit(top, 'rev-parse', 'HEAD'));
  });
});
