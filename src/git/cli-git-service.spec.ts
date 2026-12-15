import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CliGitService, GitError, parseNumStat } from './cli-git-service.js';

class TempRepo {
  readonly root: string;

  constructor() {
    this.root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fac-git-')));
    this.git('init', '-q', '-b', 'main');
    this.git('config', 'user.email', 'fac@example.com');
    this.git('config', 'user.name', 'fac');
    this.git('config', 'commit.gpgsign', 'false');
    fs.writeFileSync(path.join(this.root, 'README.md'), 'hello\n');
    this.git('add', '.');
    this.git('commit', '-q', '-m', 'initial');
  }

  git(...args: string[]): string {
    return execFileSync('git', args, { cwd: this.root, encoding: 'utf8' }).trim();
  }

  path(...parts: string[]): string {
    return path.join(this.root, ...parts);
  }

  /** A bare repo in its own temp dir, added as `origin`; removed by dispose(). */
  addBareOrigin(): string {
    const origin = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fac-git-origin-')));
    execFileSync('git', ['init', '--bare', '-q', '-b', 'main'], { cwd: origin });
    this.origin = origin;
    this.git('remote', 'add', 'origin', origin);
    return origin;
  }

  dispose(): void {
    fs.rmSync(this.root, { recursive: true, force: true });
    if (this.origin !== undefined) fs.rmSync(this.origin, { recursive: true, force: true });
  }

  private origin: string | undefined;
}

describe('CliGitService', () => {
  const git = new CliGitService();
  let repo: TempRepo;

  beforeEach(() => {
    repo = new TempRepo();
  });

  afterEach(() => {
    repo.dispose();
  });

  it('resolves a ref to its commit sha', () => {
    expect(git.revParse(repo.root, 'main')).toBe(repo.git('rev-parse', 'HEAD'));
  });

  it('adds a worktree on a new branch and finds the main root from inside it', () => {
    const worktreePath = repo.path('.factory', 'worktrees', 'T-001');
    const baseRef = git.revParse(repo.root, 'main');

    git.addWorktree({ repoRoot: repo.root, worktreePath, branch: 'fac/T-001', baseRef });

    expect(fs.existsSync(path.join(worktreePath, 'README.md'))).toBe(true);
    expect(repo.git('-C', worktreePath, 'branch', '--show-current')).toBe('fac/T-001');
    expect(git.mainRepoRoot(worktreePath)).toBe(repo.root);
    expect(git.mainRepoRoot(repo.root)).toBe(repo.root);
  });

  it('reports untracked files as dirty', () => {
    expect(git.isClean(repo.root)).toBe(true);

    fs.writeFileSync(repo.path('new.txt'), 'x');

    expect(git.isClean(repo.root)).toBe(false);
  });

  it('removes a worktree, refusing a dirty one unless forced', () => {
    const worktreePath = repo.path('wt');
    git.addWorktree({ repoRoot: repo.root, worktreePath, branch: 'b', baseRef: 'main' });
    fs.writeFileSync(path.join(worktreePath, 'dirty.txt'), 'x');

    expect(() => git.removeWorktree({ repoRoot: repo.root, worktreePath, force: false })).toThrow(GitError);
    git.removeWorktree({ repoRoot: repo.root, worktreePath, force: true });

    expect(fs.existsSync(worktreePath)).toBe(false);
  });

  it('deletes a branch, refusing an unmerged one unless forced', () => {
    const worktreePath = repo.path('wt');
    git.addWorktree({ repoRoot: repo.root, worktreePath, branch: 'b', baseRef: 'main' });
    fs.writeFileSync(path.join(worktreePath, 'work.txt'), 'x');
    repo.git('-C', worktreePath, 'add', '.');
    repo.git('-C', worktreePath, 'commit', '-q', '-m', 'work');
    git.removeWorktree({ repoRoot: repo.root, worktreePath, force: true });

    expect(() => git.deleteBranch({ repoRoot: repo.root, branch: 'b', force: false })).toThrow(GitError);
    git.deleteBranch({ repoRoot: repo.root, branch: 'b', force: true });

    expect(repo.git('branch', '--list', 'b')).toBe('');
  });

  describe('diffNoIndex', () => {
    function write(relative: string, content: string): void {
      fs.mkdirSync(path.dirname(repo.path(relative)), { recursive: true });
      fs.writeFileSync(repo.path(relative), content);
    }

    function diff(left: string | undefined, right: string, color = false): string {
      return git.diffNoIndex({ cwd: repo.root, ...(left === undefined ? {} : { left }), right, color });
    }

    it('returns the unified diff of two files', () => {
      write('a/repo.md', 'old\nsame\n');
      write('b/repo.md', 'new\nsame\n');

      const output = diff('a/repo.md', 'b/repo.md');

      expect(output).toContain('@@');
      expect(output).toContain('-old');
      expect(output).toContain('+new');
      expect(output.endsWith('\n')).toBe(true);
    });

    it('returns an empty string for identical files', () => {
      write('a/repo.md', 'same\n');
      write('b/repo.md', 'same\n');

      expect(diff('a/repo.md', 'b/repo.md')).toBe('');
    });

    it('diffs the right side as a new file when left is absent', () => {
      write('b/new.md', 'hello\n');

      const output = diff(undefined, 'b/new.md');

      expect(output).toContain('new file mode');
      expect(output).toContain('+hello');
    });

    it('diffs a file whose name starts with a dash', () => {
      write('-x', 'one\n');
      write('-y', 'two\n');

      expect(diff('-x', '-y')).toContain('+two');
    });

    it('colors the diff only when asked', () => {
      write('a/repo.md', 'old\n');
      write('b/repo.md', 'new\n');

      expect(diff('a/repo.md', 'b/repo.md', true)).toContain('\u001b[');
      expect(diff('a/repo.md', 'b/repo.md', false)).not.toContain('\u001b[');
    });

    it('throws GitError for a missing right side', () => {
      write('a/repo.md', 'old\n');

      expect(() => diff('a/repo.md', 'b/missing.md')).toThrow(GitError);
    });
  });

  it('splits worktree changes into committed and uncommitted, untracked files included', () => {
    repo.git('checkout', '-q', '-b', 'task');
    fs.writeFileSync(repo.path('README.md'), 'hello\nmore\nlines\n');
    fs.writeFileSync(repo.path('added.txt'), 'a\nb\nc\n');
    repo.git('add', '.');
    repo.git('commit', '-q', '-m', 'work');
    fs.writeFileSync(repo.path('README.md'), 'changed\nmore\nlines\n');
    fs.writeFileSync(repo.path('untracked.txt'), 'x\ny\n');
    fs.writeFileSync(repo.path('.gitignore'), 'ignored.txt\n');
    fs.writeFileSync(repo.path('ignored.txt'), 'never counted\n');
    const statusBefore = repo.git('status', '--porcelain');

    const changes = git.worktreeChanges(repo.root, 'main');

    expect(changes.committed).toEqual([
      { path: 'README.md', insertions: 2, deletions: 0 },
      { path: 'added.txt', insertions: 3, deletions: 0 },
    ]);
    expect(changes.uncommitted).toEqual([
      { path: '.gitignore', insertions: 1, deletions: 0 },
      { path: 'README.md', insertions: 1, deletions: 1 },
      { path: 'untracked.txt', insertions: 2, deletions: 0 },
    ]);
    expect(repo.git('status', '--porcelain')).toBe(statusBefore);
  });

  it('counts committed changes from the merge base, so later base commits do not show', () => {
    repo.git('checkout', '-q', '-b', 'task');
    fs.writeFileSync(repo.path('task.txt'), 'task\n');
    repo.git('add', '.');
    repo.git('commit', '-q', '-m', 'task');
    repo.git('checkout', '-q', 'main');
    fs.writeFileSync(repo.path('base.txt'), 'base\n');
    repo.git('add', '.');
    repo.git('commit', '-q', '-m', 'base moved on');
    repo.git('checkout', '-q', 'task');

    expect(git.worktreeChanges(repo.root, 'main')).toEqual({
      committed: [{ path: 'task.txt', insertions: 1, deletions: 0 }],
      uncommitted: [],
    });
  });

  it('reports no changes for a checkout equal to its base', () => {
    expect(git.worktreeChanges(repo.root, 'main')).toEqual({ committed: [], uncommitted: [] });
  });

  it('tells whether a local branch exists', () => {
    repo.git('branch', 'b');

    expect(git.branchExists(repo.root, 'b')).toBe(true);
    expect(git.branchExists(repo.root, 'missing')).toBe(false);
  });

  it('prunes a worktree whose directory was deleted', () => {
    const worktreePath = repo.path('wt');
    git.addWorktree({ repoRoot: repo.root, worktreePath, branch: 'b', baseRef: 'main' });
    fs.rmSync(worktreePath, { recursive: true, force: true });

    git.pruneWorktrees(repo.root);

    expect(repo.git('worktree', 'list')).not.toContain(worktreePath);
    git.deleteBranch({ repoRoot: repo.root, branch: 'b', force: true });
  });

  it('finds and deletes a branch on the remote', () => {
    repo.addBareOrigin();
    repo.git('push', '-q', 'origin', 'main:b');
    const request = { repoRoot: repo.root, remote: 'origin', branch: 'b' };

    expect(git.remoteBranchExists(request)).toBe(true);
    git.deleteRemoteBranch(request);

    expect(git.remoteBranchExists(request)).toBe(false);
  });

  it('reports no remote branch when the remote is not configured', () => {
    expect(git.remoteBranchExists({ repoRoot: repo.root, remote: 'origin', branch: 'b' })).toBe(false);
  });

  it('throws GitError carrying stderr', () => {
    const failure = captureError(() => git.revParse(repo.root, 'no-such-branch'));

    expect(failure).toBeInstanceOf(GitError);
    expect((failure as GitError).stderr).not.toBe('');
    expect((failure as GitError).message).toContain('git rev-parse');
  });
});

describe('parseNumStat', () => {
  it('reads NUL-separated numstat records and counts binary files as zero lines', () => {
    expect(parseNumStat('3\t1\tsrc/a b.ts\u0000-\t-\tlogo.png\u0000')).toEqual([
      { path: 'src/a b.ts', insertions: 3, deletions: 1 },
      { path: 'logo.png', insertions: 0, deletions: 0 },
    ]);
  });

  it('reads empty output as no files', () => {
    expect(parseNumStat('')).toEqual([]);
  });
});

function captureError(action: () => unknown): unknown {
  try {
    action();
  } catch (error) {
    return error;
  }
  return undefined;
}
