import { execFileSync } from 'node:child_process';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { BASE_COMMITS_PREFIX, parseRebaseConflict, REBASE_CONFLICT_PREFIX } from '../engine/rebase-conflict.js';
import { StageScriptRepo } from '../testing/stage-script-repo.js';

const BRANCH = 'factory/T-001-a';
const CONFLICT_HEADER = `${REBASE_CONFLICT_PREFIX} ${BRANCH} does not rebase cleanly onto origin/main`;

let stage: StageScriptRepo;

beforeEach(() => {
  stage = StageScriptRepo.create({ branch: BRANCH, files: { 'shared.txt': 'line one\n', 'notes.md': 'note one\n' } });
});

afterEach(() => {
  stage.remove();
});

function commitConflictingChanges(): void {
  stage.commitOnBranch({ files: { 'shared.txt': 'task change\n', 'notes.md': 'task note\n' }, message: 'task change' });
  stage.repo.advanceOriginMain({ files: { 'shared.txt': 'main change\n', 'notes.md': 'main note\n' }, message: 'other task' });
}

function commitCleanChanges(): void {
  stage.commitOnBranch({ files: { 'feature.txt': 'feature\n' }, message: 'add feature' });
}

function descendsFromOriginMain(): boolean {
  const originMain = stage.repo.originGit('rev-parse', 'main');
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', originMain, 'HEAD'], { cwd: stage.repo.root });
    return true;
  } catch {
    return false;
  }
}

function conflictReport(tail: string[]): { header: string | undefined; files: string[] | undefined; commits: string[] } {
  const markerIndex = tail.findIndex((line) => line.startsWith(BASE_COMMITS_PREFIX));
  return {
    header: tail.find((line) => line.startsWith(REBASE_CONFLICT_PREFIX)),
    files: parseRebaseConflict(tail)?.files.sort(),
    commits: markerIndex === -1 ? [] : tail.slice(markerIndex + 1),
  };
}

describe('shipped pr stage', () => {
  it('fails with every conflicting file in the output tail and restores the branch', async () => {
    commitConflictingChanges();
    const before = stage.head();

    const result = await stage.runStage('pr');

    expect(result.exitCode).not.toBe(0);
    expect(conflictReport(result.tail)).toEqual({
      header: expect.stringMatching(new RegExp(`^${CONFLICT_HEADER}`)),
      files: ['notes.md', 'shared.txt'],
      commits: [expect.stringMatching(/^[0-9a-f]{7,} other task$/)],
    });
    expect(stage.isRebaseInProgress()).toBe(false);
    expect(stage.repo.git('status')).not.toContain('rebase in progress');
    expect(stage.head()).toBe(before);
    expect(stage.gh.calls()).toEqual([]);
    expect(stage.repo.originGit('branch', '--list', BRANCH)).toBe('');
  });

  it('rebases onto the new main tip and force-pushes over an older push', async () => {
    commitCleanChanges();
    stage.repo.git('push', '-q', '--set-upstream', 'origin', BRANCH);
    stage.repo.advanceOriginMain({ files: { 'shared.txt': 'main change\n' }, message: 'other task' });
    const before = stage.head();

    const result = await stage.runStage('pr');

    expect(result.exitCode).toBe(0);
    expect(stage.head()).not.toBe(before);
    expect(descendsFromOriginMain()).toBe(true);
    expect(stage.repo.originGit('rev-parse', BRANCH)).toBe(stage.head());
    expect(stage.gh.calls()).toContain(`pr view ${BRANCH} --json url --jq .url`);
    expect(stage.gh.calls().some((call) => call.startsWith(`pr create --head ${BRANCH} --base main`))).toBe(true);
  });

  it('pushes a branch that origin has never seen', async () => {
    commitCleanChanges();
    stage.repo.advanceOriginMain({ files: { 'shared.txt': 'main change\n' }, message: 'other task' });

    const result = await stage.runStage('pr');

    expect(result.exitCode).toBe(0);
    expect(descendsFromOriginMain()).toBe(true);
    expect(stage.repo.originGit('rev-parse', BRANCH)).toBe(stage.head());
  });
});

describe('shipped merge stage', () => {
  it('fails on conflict without calling gh pr merge and leaves HEAD and worktree unchanged', async () => {
    commitConflictingChanges();
    const before = stage.head();
    const worktreesBefore = stage.repo.git('worktree', 'list', '--porcelain');

    const result = await stage.runStage('merge');

    expect(result.exitCode).not.toBe(0);
    expect(conflictReport(result.tail)).toEqual({
      header: expect.stringMatching(new RegExp(`^${CONFLICT_HEADER}`)),
      files: ['notes.md', 'shared.txt'],
      commits: [expect.stringMatching(/^[0-9a-f]{7,} other task$/)],
    });
    expect(stage.gh.calls().some((call) => call.startsWith('pr merge'))).toBe(false);
    expect(stage.head()).toBe(before);
    expect(stage.repo.git('status', '--porcelain')).toBe('');
    expect(stage.isRebaseInProgress()).toBe(false);
    expect(stage.repo.git('worktree', 'list', '--porcelain')).toBe(worktreesBefore);
  });

  it('merges a branch that rebases cleanly without rebasing it', async () => {
    commitCleanChanges();
    stage.repo.advanceOriginMain({ files: { 'shared.txt': 'main change\n' }, message: 'other task' });
    const before = stage.head();
    const worktreesBefore = stage.repo.git('worktree', 'list', '--porcelain');

    const result = await stage.runStage('merge');

    expect(result.exitCode).toBe(0);
    expect(stage.gh.calls()).toContain(`pr merge ${BRANCH} --squash`);
    expect(stage.head()).toBe(before);
    expect(stage.repo.git('worktree', 'list', '--porcelain')).toBe(worktreesBefore);
  });
});
