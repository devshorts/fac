import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { ChangeSet } from './change-set.js';

import { processEnvironment } from '../env/process.environment.js';
import { ChangeFixtureRepo } from '../testing/change-fixture-repo.js';
import { ChangedFilesReader, type ChangedFilesRequest } from './changed-files-reader.js';
import { CliGitService } from './cli-git-service.js';
import { GitError } from './git-error.js';

describe('ChangedFilesReader', () => {
  let repo: ChangeFixtureRepo;

  beforeEach(() => {
    repo = new ChangeFixtureRepo();
  });

  afterEach(() => {
    repo.dispose();
  });

  function read(overrides: Partial<ChangedFilesRequest> = {}): Promise<ChangeSet> {
    return new ChangedFilesReader(new CliGitService(processEnvironment())).read({
      worktree: repo.worktree,
      repoRoot: repo.root,
      branch: repo.branch,
      baseRef: repo.baseRef,
      baseBranch: 'main',
      ...overrides,
    });
  }

  function statesOf(set: ChangeSet): string[] {
    return set.files.map(file => `${file.path} ${file.status} ${file.commit}`);
  }

  function numstat(): string[] {
    return repo
      .git('diff', '--numstat', '--find-renames', repo.git('merge-base', 'HEAD', 'origin/main'))
      .split('\n')
      .map(line => line.split('\t').slice(0, 2).join(' '));
  }

  it('lists added, modified, deleted and renamed files with the counts git numstat gives', async () => {
    const set = await read();

    expect(statesOf(set)).toEqual([
      'a.txt modified committed',
      'b.txt deleted committed',
      'd.txt renamed committed',
      'new.txt added committed',
    ]);

    expect(set.files[2]?.oldPath).toBe('c.txt');
    expect(set.files.map(file => `${file.additions} ${file.deletions}`)).toEqual(numstat());
    expect(set.totals).toEqual({ files: 4, insertions: 4, deletions: 3 });
    expect(set.uncommittedFiles).toBe(0);
    expect(set.source).toEqual({ kind: 'worktree', base: 'origin/main' });
  });

  it('marks uncommitted edits and untracked files, and the hunk that holds the edit', async () => {
    repo.editLine('a.txt', 18, 'a uncommitted');
    repo.write('e.txt', 'e1\n');

    const set = await read();

    expect(statesOf(set)).toEqual([
      'a.txt modified both',
      'b.txt deleted committed',
      'd.txt renamed committed',
      'e.txt added uncommitted',
      'new.txt added committed',
    ]);

    expect(set.files[0]?.hunks.map(hunk => hunk.commit)).toEqual(['committed', 'uncommitted']);
    expect(set.files[3]?.hunks.map(hunk => hunk.commit)).toEqual(['uncommitted']);
    expect(set.totals).toEqual({ files: 5, insertions: 6, deletions: 4 });
    expect(set.uncommittedFiles).toBe(2);
  });

  it('marks a file edited in a commit and then renamed as both', async () => {
    repo.editLine('d.txt', 4, 'c edited');
    repo.commit('edit d');
    repo.rename('d.txt', 'f.txt');

    expect(statesOf(await read())).toContain('f.txt renamed both');
  });

  it('lists a file replaced by a symlink once, with the counts git numstat gives', async () => {
    repo.replaceWithSymlink('a.txt', 'new.txt');

    const set = await read();

    expect(statesOf(set)).toEqual([
      'a.txt modified both',
      'b.txt deleted committed',
      'd.txt renamed committed',
      'new.txt added committed',
    ]);

    expect(set.files.map(file => `${file.additions} ${file.deletions}`)).toEqual(numstat());
    expect(set.files[0]?.hunks.map(hunk => hunk.commit)).toEqual(['uncommitted', 'uncommitted']);
    expect(set.uncommittedFiles).toBe(1);
  });

  it('diffs against the merge base after a rebase, so base commits do not show', async () => {
    repo.rebaseOntoNewMain({ 'from-main.txt': 'main\n' });

    expect((await read()).files.map(file => file.path)).toEqual(['a.txt', 'b.txt', 'd.txt', 'new.txt']);
  });

  it('leaves out base commits that origin/main does not have yet', async () => {
    const baseRef = repo.rebaseOntoUntrackedMain({ 'from-main.txt': 'main\n' });

    const set = await read({ baseRef });

    expect(set.files.map(file => file.path)).toEqual(['a.txt', 'b.txt', 'd.txt', 'new.txt']);
    expect(set.source).toEqual({ kind: 'worktree', base: 'origin/main' });
  });

  it('falls back to the commit the branch was cut from without an origin base', async () => {
    repo.mainGit('update-ref', '-d', 'refs/remotes/origin/main');

    const set = await read();

    expect(set.files).toHaveLength(4);
    expect(set.source).toEqual({ kind: 'worktree', base: repo.baseRef.slice(0, 8) });
  });

  it('diffs against the cut commit when the task has no base branch', async () => {
    expect((await read({ baseBranch: undefined })).source).toEqual({
      kind: 'worktree',
      base: repo.baseRef.slice(0, 8),
    });
  });

  describe('without a worktree', () => {
    function readBranch(overrides: Partial<ChangedFilesRequest> = {}): Promise<ChangeSet> {
      repo.removeWorktree();

      return read({ ...overrides, worktree: undefined });
    }

    it('shows the kept branch with every file committed', async () => {
      const set = await readBranch();

      expect(statesOf(set)).toEqual([
        'a.txt modified committed',
        'b.txt deleted committed',
        'd.txt renamed committed',
        'new.txt added committed',
      ]);

      expect(set.files.flatMap(file => file.hunks).every(hunk => hunk.commit === 'committed')).toBe(true);
      expect(set.source).toEqual({ kind: 'branch', branch: repo.branch });
    });

    it('leaves out base commits the branch was rebased onto', async () => {
      repo.rebaseOntoNewMain({ 'from-main.txt': 'main\n' });

      expect((await readBranch()).files.map(file => file.path)).toEqual(['a.txt', 'b.txt', 'd.txt', 'new.txt']);
    });

    it('leaves out base commits that origin/main does not have yet', async () => {
      const baseRef = repo.rebaseOntoUntrackedMain({ 'from-main.txt': 'main\n' });

      expect((await readBranch({ baseRef })).files.map(file => file.path)).toEqual([
        'a.txt',
        'b.txt',
        'd.txt',
        'new.txt',
      ]);
    });

    it('still shows the work of a branch the base branch contains', async () => {
      repo.mainGit('update-ref', 'refs/remotes/origin/main', repo.branch);

      expect((await readBranch()).files).toHaveLength(4);
    });

    it('reads gone once the branch is deleted too', async () => {
      repo.removeWorktree();
      repo.mainGit('branch', '-D', repo.branch);

      expect(await read({ worktree: undefined })).toMatchObject({
        source: { kind: 'gone' },
        files: [],
        uncommittedFiles: 0,
      });
    });
  });

  it('rejects with a git failure', async () => {
    repo.mainGit('update-ref', '-d', 'refs/remotes/origin/main');

    await expect(read({ baseRef: 'f'.repeat(40) })).rejects.toThrow(GitError);
  });
});
