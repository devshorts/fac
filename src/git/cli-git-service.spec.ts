import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { UnifiedDiffRequest } from './git-service.js';

import { processEnvironment } from '../env/process.environment.js';
import { SshStub } from '../testing/ssh-stub.js';
import { TempRepo } from '../testing/temp-repo.js';
import { CliGitService, parseNumStat } from './cli-git-service.js';
import { GitError } from './git-error.js';
import { DELETED_CONTENT } from './git-service.js';
import { parseUnifiedDiff } from './unified-diff.js';

describe('CliGitService', () => {
  const git = new CliGitService(processEnvironment());
  let repo: TempRepo;

  beforeEach(() => {
    repo = TempRepo.createUninitialized({ 'README.md': 'hello\n' });
  });

  afterEach(() => {
    repo.remove();
  });

  /** Commits one file on the checked-out branch and returns the new HEAD sha. */
  function commitFile(name: string, content: string): string {
    commitFiles({ [name]: content });

    return repo.git('rev-parse', 'HEAD');
  }

  function commitFiles(files: Readonly<Record<string, string>>): void {
    Object.entries(files).forEach(([name, content]) => {
      repo.writeFile(name, content);
    });

    repo.commitAll('work');
  }

  it('resolves a ref to its commit sha', () => {
    expect(git.revParse(repo.root, 'main')).toBe(repo.git('rev-parse', 'HEAD'));
  });

  it('adds a worktree on a new branch and finds the main root from inside it', () => {
    const worktreePath = path.join(repo.root, '.factory', 'worktrees', 'T-001');
    const baseRef = git.revParse(repo.root, 'main');

    git.addWorktree({ repoRoot: repo.root, worktreePath, branch: 'fac/T-001', baseRef });

    expect(fs.existsSync(path.join(worktreePath, 'README.md'))).toBe(true);
    expect(repo.git('-C', worktreePath, 'branch', '--show-current')).toBe('fac/T-001');
    expect(git.mainRepoRoot(worktreePath)).toBe(repo.root);
    expect(git.mainRepoRoot(repo.root)).toBe(repo.root);
  });

  it('finds the root of a linked worktree from a folder inside it', () => {
    const worktreePath = path.join(repo.root, 'wt');
    git.addWorktree({ repoRoot: repo.root, worktreePath, branch: 'b', baseRef: 'main' });
    const inside = path.join(worktreePath, 'a', 'b');
    fs.mkdirSync(inside, { recursive: true });

    expect(git.checkoutRoot(inside)).toBe(worktreePath);
  });

  it('lists tracked and untracked files that match a pathspec, but no ignored ones', () => {
    commitFiles({ 'b/x.yaml': 'b', 'a/x.yaml': 'a', 'a/y.yaml': 'y', '.gitignore': 'ignored/\n' });
    repo.writeFile('new folder/x.yaml', 'new');
    repo.writeFile('ignored/x.yaml', 'ignored');

    expect(git.listFiles(repo.root, ':(glob)**/x.yaml')).toEqual(['a/x.yaml', 'b/x.yaml', 'new folder/x.yaml']);
    expect(git.listFiles(repo.root, ':(glob)**/none.yaml')).toEqual([]);
  });

  it('reports untracked files as dirty', () => {
    expect(git.isClean(repo.root)).toBe(true);

    repo.writeFile('new.txt', 'x');

    expect(git.isClean(repo.root)).toBe(false);
  });

  it('removes a worktree, refusing a dirty one unless forced', () => {
    const worktreePath = path.join(repo.root, 'wt');
    git.addWorktree({ repoRoot: repo.root, worktreePath, branch: 'b', baseRef: 'main' });
    fs.writeFileSync(path.join(worktreePath, 'dirty.txt'), 'x');

    expect(() => {
      git.removeWorktree({ repoRoot: repo.root, worktreePath, force: false });
    }).toThrow(GitError);

    git.removeWorktree({ repoRoot: repo.root, worktreePath, force: true });

    expect(fs.existsSync(worktreePath)).toBe(false);
  });

  it('deletes a branch, refusing an unmerged one unless forced', () => {
    const worktreePath = path.join(repo.root, 'wt');
    git.addWorktree({ repoRoot: repo.root, worktreePath, branch: 'b', baseRef: 'main' });
    fs.writeFileSync(path.join(worktreePath, 'work.txt'), 'x');
    repo.git('-C', worktreePath, 'add', '.');
    repo.git('-C', worktreePath, 'commit', '-q', '-m', 'work');
    git.removeWorktree({ repoRoot: repo.root, worktreePath, force: true });

    expect(() => {
      git.deleteBranch({ repoRoot: repo.root, branch: 'b', force: false });
    }).toThrow(GitError);

    git.deleteBranch({ repoRoot: repo.root, branch: 'b', force: true });

    expect(repo.git('branch', '--list', 'b')).toBe('');
  });

  describe('diffNoIndex', () => {
    function diff(left: string | undefined, right: string, color = false): string {
      return git.diffNoIndex({ cwd: repo.root, ...(left === undefined ? {} : { left }), right, color });
    }

    it('returns the unified diff of two files', () => {
      repo.writeFile('a/repo.md', 'old\nsame\n');
      repo.writeFile('b/repo.md', 'new\nsame\n');

      const output = diff('a/repo.md', 'b/repo.md');

      expect(output).toContain('@@');
      expect(output).toContain('-old');
      expect(output).toContain('+new');
      expect(output.endsWith('\n')).toBe(true);
    });

    it('returns an empty string for identical files', () => {
      repo.writeFile('a/repo.md', 'same\n');
      repo.writeFile('b/repo.md', 'same\n');

      expect(diff('a/repo.md', 'b/repo.md')).toBe('');
    });

    it('diffs the right side as a new file when left is absent', () => {
      repo.writeFile('b/new.md', 'hello\n');

      const output = diff(undefined, 'b/new.md');

      expect(output).toContain('new file mode');
      expect(output).toContain('+hello');
    });

    it('diffs a file whose name starts with a dash', () => {
      repo.writeFile('-x', 'one\n');
      repo.writeFile('-y', 'two\n');

      expect(diff('-x', '-y')).toContain('+two');
    });

    it('colors the diff only when asked', () => {
      repo.writeFile('a/repo.md', 'old\n');
      repo.writeFile('b/repo.md', 'new\n');

      expect(diff('a/repo.md', 'b/repo.md', true)).toContain('\u001b[');
      expect(diff('a/repo.md', 'b/repo.md', false)).not.toContain('\u001b[');
    });

    it('throws GitError for a missing right side', () => {
      repo.writeFile('a/repo.md', 'old\n');

      expect(() => diff('a/repo.md', 'b/missing.md')).toThrow(GitError);
    });
  });

  it('finds the merge base of two refs', () => {
    const base = repo.git('rev-parse', 'HEAD');
    repo.git('checkout', '-q', '-b', 'task');
    commitFiles({ 'task.txt': 'task\n' });
    repo.git('checkout', '-q', 'main');
    commitFiles({ 'base.txt': 'base\n' });

    expect(git.mergeBase(repo.root, 'task', ['main'])).toBe(base);
    expect(() => git.mergeBase(repo.root, 'task', ['origin/main'])).toThrow(GitError);
  });

  it('finds the merge base closest to the ref among several bases', () => {
    repo.git('checkout', '-q', '-b', 'task');
    const movedTo = commitFile('base.txt', 'base\n');
    commitFile('task.txt', 'task\n');

    expect(git.mergeBase(repo.root, 'task', ['main', movedTo])).toBe(movedTo);
    expect(git.mergeBase(repo.root, 'task', [movedTo, 'main'])).toBe(movedTo);
  });

  describe('unifiedDiff', () => {
    async function filesOf(request: Omit<UnifiedDiffRequest, 'cwd'>): Promise<string[]> {
      return parseUnifiedDiff(await git.unifiedDiff({ cwd: repo.root, ...request })).map(file =>
        [file.status, ...(file.oldPath === undefined ? [] : [file.oldPath]), file.path].join(' ')
      );
    }

    it('diffs a ref against a commit, without what the worktree adds', async () => {
      repo.git('checkout', '-q', '-b', 'task');
      commitFiles({ 'task.txt': 'task\n' });
      repo.writeFile('wip.txt', 'wip\n');

      expect(await filesOf({ from: 'main', to: { kind: 'commit', ref: 'HEAD' } })).toEqual(['added task.txt']);
    });

    it('diffs a ref against the worktree with untracked files, leaving the real index alone', async () => {
      const body = Array.from({ length: 10 }, (_, index) => `line ${index}\n`).join('');
      commitFiles({ 'old.txt': body, 'gone.txt': 'gone\n', '.gitignore': 'ignored.txt\n' });
      repo.writeFile('README.md', 'changed\n');
      repo.writeFile('my notes.txt', 'x\n');
      repo.writeFile('empty file', '');
      repo.writeFile('ignored.txt', 'never shown\n');
      fs.rmSync(path.join(repo.root, 'gone.txt'));
      fs.renameSync(path.join(repo.root, 'old.txt'), path.join(repo.root, 'new.txt'));
      const statusBefore = repo.git('status', '--porcelain');

      expect((await filesOf({ from: 'HEAD', to: { kind: 'worktree' } })).sort()).toEqual([
        'added empty file',
        'added my notes.txt',
        'deleted gone.txt',
        'modified README.md',
        'renamed old.txt new.txt',
      ]);

      expect(repo.git('status', '--porcelain')).toBe(statusBefore);
      expect(repo.git('diff', '--cached')).toBe('');
    });

    it('returns an empty string when nothing changed', async () => {
      expect(await git.unifiedDiff({ cwd: repo.root, from: 'HEAD', to: { kind: 'worktree' } })).toBe('');
    });

    it.each([
      ['diff.mnemonicPrefix', 'true'],
      ['diff.noprefix', 'true'],
      ['diff.suppressBlankEmpty', 'true'],
      ['diff.context', '0'],
      ['diff.interHunkContext', '20'],
      ['diff.renames', 'false'],
      ['color.ui', 'always'],
    ])('ignores %s=%s in the git config', async (key, value) => {
      commitFiles({ 'a.txt': 'one\ntwo\n\n' });
      repo.writeFile('a.txt', 'ONE\ntwo\n\n');
      repo.git('config', key, value);

      const output = await git.unifiedDiff({ cwd: repo.root, from: 'HEAD', to: { kind: 'worktree' } });

      expect(output).toContain('\n--- a/a.txt\n+++ b/a.txt\n@@ -1,3 +1,3 @@\n-one\n+ONE\n two\n \n');
    });

    it('keeps names with non-ASCII letters readable', async () => {
      repo.writeFile('na\u00efve.txt', 'x\n');

      expect(await filesOf({ from: 'HEAD', to: { kind: 'worktree' } })).toEqual(['added na\u00efve.txt']);
    });

    it('reads a diff larger than the default output buffer', async () => {
      repo.writeFile('big.txt', `${'x'.repeat(99)}\n`.repeat(20_000));

      const output = await git.unifiedDiff({ cwd: repo.root, from: 'HEAD', to: { kind: 'worktree' } });

      expect(output.length).toBeGreaterThan(2_000_000);
    });

    it('rejects with GitError for an unknown ref', async () => {
      const reading = git.unifiedDiff({ cwd: repo.root, from: 'nope', to: { kind: 'worktree' } });

      await expect(reading).rejects.toThrow(GitError);
    });

    it.each<UnifiedDiffRequest['to']>([{ kind: 'commit', ref: 'HEAD' }, { kind: 'worktree' }])(
      'lets the event loop turn while it reads a unified diff against a $kind',
      async to => {
        let settled = false;

        const reading = git.unifiedDiff({ cwd: repo.root, from: 'HEAD', to }).finally(() => (settled = true));
        await setImmediate();

        expect(settled).toBe(false);
        await reading;
      }
    );
  });

  it('splits worktree changes into committed and uncommitted, untracked files included', async () => {
    repo.git('checkout', '-q', '-b', 'task');
    repo.writeFile('README.md', 'hello\nmore\nlines\n');
    repo.writeFile('added.txt', 'a\nb\nc\n');
    repo.git('add', '.');
    repo.git('commit', '-q', '-m', 'work');
    repo.writeFile('README.md', 'changed\nmore\nlines\n');
    repo.writeFile('untracked.txt', 'x\ny\n');
    repo.writeFile('.gitignore', 'ignored.txt\n');
    repo.writeFile('ignored.txt', 'never counted\n');
    const statusBefore = repo.git('status', '--porcelain');
    const readIndex = () => fs.readFileSync(path.join(repo.root, '.git', 'index'));
    const indexBefore = readIndex();

    const changes = await git.worktreeChanges(repo.root, ['main']);

    expect(changes.committed).toEqual([
      { path: 'README.md', insertions: 2, deletions: 0 },
      { path: 'added.txt', insertions: 3, deletions: 0 },
    ]);

    expect(changes.uncommitted).toEqual([
      { path: '.gitignore', insertions: 1, deletions: 0 },
      { path: 'README.md', insertions: 1, deletions: 1 },
      { path: 'untracked.txt', insertions: 2, deletions: 0 },
    ]);

    expect(readIndex().equals(indexBefore)).toBe(true);
    expect(repo.git('status', '--porcelain')).toBe(statusBefore);
  });

  describe('the fingerprint of uncommitted content', () => {
    async function fingerprint(): Promise<string | undefined> {
      return (await git.worktreeChanges(repo.root, ['main'])).uncommittedFingerprint;
    }

    it.each([
      { name: 'a tracked file', file: 'README.md', before: 'draft one\n', after: 'draft two\n' },
      { name: 'an untracked file', file: 'new.txt', before: 'draft one\n', after: 'draft two\n' },
      { name: 'a tracked binary file', file: 'logo.bin', before: 'a\0one', after: 'a\0two' },
      { name: 'an untracked binary file', file: 'new.bin', before: 'a\0one', after: 'a\0two' },
    ])('changes when a rewrite of $name keeps its line counts', async ({ file, before, after }) => {
      commitFile('logo.bin', 'a\0base');
      repo.writeFile(file, before);
      const first = await git.worktreeChanges(repo.root, ['main']);

      repo.writeFile(file, after);
      const second = await git.worktreeChanges(repo.root, ['main']);

      expect(second.uncommitted).toEqual(first.uncommitted);
      expect(second.uncommittedFingerprint).toMatch(/^[0-9a-f]{64}$/);
      expect(second.uncommittedFingerprint).not.toBe(first.uncommittedFingerprint);
    });

    it('stays the same for the same content, also after a touch', async () => {
      repo.writeFile('README.md', 'draft\n');
      const first = await fingerprint();
      expect(await fingerprint()).toBe(first);

      fs.utimesSync(path.join(repo.root, 'README.md'), 1, 1);

      expect(await fingerprint()).toBe(first);
    });

    it('is absent when nothing is uncommitted', async () => {
      expect(await git.worktreeChanges(repo.root, ['main'])).not.toHaveProperty('uncommittedFingerprint');
    });
  });

  it('removes the temporary index after a read, whether or not it failed', async () => {
    const tmp = path.join(repo.root, '.git', 'tmp');
    fs.mkdirSync(tmp);
    vi.stubEnv('TMPDIR', tmp);
    onTestFinished(() => void vi.unstubAllEnvs());
    const worktree = { cwd: repo.root, to: { kind: 'worktree' } } as const;

    await git.unifiedDiff({ ...worktree, from: 'HEAD' });
    await git.worktreeChanges(repo.root, ['main']);
    expect(fs.readdirSync(tmp)).toEqual([]);

    await expect(git.unifiedDiff({ ...worktree, from: 'nope' })).rejects.toThrow(GitError);
    expect(fs.readdirSync(tmp)).toEqual([]);

    repo.git('checkout', '-q', '--orphan', 'empty');
    await expect(git.unifiedDiff({ ...worktree, from: 'main' })).rejects.toThrow(GitError);
    expect(fs.readdirSync(tmp)).toEqual([]);
  });

  it('lets the event loop turn while it reads worktree changes', async () => {
    let settled = false;

    const reading = git.worktreeChanges(repo.root, ['main']).finally(() => (settled = true));
    await setImmediate();

    expect(settled).toBe(false);
    await reading;
  });

  it('rejects with GitError when worktree changes cannot be read', async () => {
    await expect(git.worktreeChanges(repo.root, ['missing'])).rejects.toThrow(GitError);
    await expect(git.worktreeChanges(path.join(repo.root, 'gone'), ['main'])).rejects.toThrow(GitError);
  });

  it('counts committed changes from the merge base, so later base commits do not show', async () => {
    repo.git('checkout', '-q', '-b', 'task');
    repo.writeFile('task.txt', 'task\n');
    repo.git('add', '.');
    repo.git('commit', '-q', '-m', 'task');
    repo.git('checkout', '-q', 'main');
    repo.writeFile('base.txt', 'base\n');
    repo.git('add', '.');
    repo.git('commit', '-q', '-m', 'base moved on');
    repo.git('checkout', '-q', 'task');

    expect(await git.worktreeChanges(repo.root, ['main'])).toEqual({
      committed: [{ path: 'task.txt', insertions: 1, deletions: 0 }],
      uncommitted: [],
    });
  });

  it('reports no changes for a checkout equal to its base', async () => {
    expect(await git.worktreeChanges(repo.root, ['main'])).toEqual({ committed: [], uncommitted: [] });
  });

  it('counts committed changes from the base closest to HEAD', async () => {
    repo.git('checkout', '-q', '-b', 'task');
    const movedTo = commitFile('base.txt', 'base\n');
    commitFile('task.txt', 'task\n');

    const expected = [{ path: 'task.txt', insertions: 1, deletions: 0 }];
    expect((await git.worktreeChanges(repo.root, ['main', movedTo])).committed).toEqual(expected);
    expect((await git.worktreeChanges(repo.root, [movedTo, 'main'])).committed).toEqual(expected);
  });

  it('names the checked-out branch, and nothing on a detached HEAD', () => {
    expect(git.currentBranch(repo.root)).toBe('main');

    repo.git('checkout', '-q', '--detach');

    expect(git.currentBranch(repo.root)).toBeUndefined();
  });

  it('tells whether a commit is an ancestor of another', () => {
    const first = repo.git('rev-parse', 'HEAD');
    const second = commitFile('next.txt', 'next\n');

    expect(git.isAncestor(repo.root, { ancestor: first, descendant: second })).toBe(true);
    expect(git.isAncestor(repo.root, { ancestor: second, descendant: second })).toBe(true);
    expect(git.isAncestor(repo.root, { ancestor: second, descendant: first })).toBe(false);
  });

  describe('forkPoint', () => {
    it('finds the commit a rewritten branch was at when HEAD left it', () => {
      const first = repo.git('rev-parse', 'HEAD');
      repo.git('checkout', '-q', '-b', 'below');
      const left = commitFile('below.txt', 'one');
      repo.git('checkout', '-q', '-b', 'above');
      commitFile('above.txt', 'x');
      repo.git('branch', '-f', 'below', first);

      expect(git.forkPoint(repo.root, 'refs/heads/below')).toBe(left);
    });

    it('finds none when the branch was never at a commit of HEAD', () => {
      const first = repo.git('rev-parse', 'HEAD');
      commitFile('a.txt', 'a');
      repo.git('branch', 'other', repo.git('commit-tree', 'HEAD^{tree}', '-p', first, '-m', 'other'));

      expect(git.forkPoint(repo.root, 'refs/heads/other')).toBeUndefined();
    });

    it('finds none for a ref that does not exist', () => {
      expect(git.forkPoint(repo.root, 'refs/remotes/origin/missing')).toBeUndefined();
    });
  });

  it('knows every commit a branch has been at', () => {
    const first = repo.git('rev-parse', 'HEAD');
    const dropped = commitFile('a.txt', 'a');
    repo.git('reset', '-q', '--hard', first);
    const elsewhere = repo.git('commit-tree', 'HEAD^{tree}', '-p', first, '-m', 'elsewhere');

    expect(git.hasBeenAt(repo.root, { branch: 'main', commit: dropped })).toBe(true);
    expect(git.hasBeenAt(repo.root, { branch: 'main', commit: elsewhere })).toBe(false);
    expect(git.hasBeenAt(repo.root, { branch: 'missing', commit: first })).toBe(false);
  });

  it('sets a tracking branch, so that a lease expects its commit', () => {
    repo.addBareOrigin();
    const remote = repo.advanceOriginBranch('main', { files: { 'web.txt': 'edit\n' }, message: 'edit' });
    git.fetchBranch({ cwd: repo.root, remote: 'origin', branch: 'main', timeoutMs: 10_000 });
    repo.git('reset', '-q', '--hard', remote);
    commitFile('a.txt', 'a');

    git.setTrackingBranch(repo.root, { remote: 'origin', branch: 'main', commit: remote });

    expect(repo.git('rev-parse', 'refs/remotes/origin/main')).toBe(remote);
    repo.git('push', '-q', '--force-with-lease', '--force-if-includes', 'origin', 'main');
    expect(repo.originGit('rev-parse', 'main')).toBe(repo.git('rev-parse', 'HEAD'));
  });

  describe('fastForward', () => {
    it('moves the checked-out branch and its files forward', () => {
      repo.git('branch', 'task');
      const newer = commitFile('next.txt', 'next\n');
      repo.git('checkout', '-q', 'task');

      git.fastForward(repo.root, newer);

      expect(repo.git('rev-parse', 'task')).toBe(newer);
      expect(git.currentBranch(repo.root)).toBe('task');
      expect(fs.existsSync(path.join(repo.root, 'next.txt'))).toBe(true);
    });

    it('throws GitError on diverged history and leaves the branch in place', () => {
      repo.git('branch', 'task');
      const onMain = commitFile('main.txt', 'main\n');
      repo.git('checkout', '-q', 'task');
      const onTask = commitFile('task.txt', 'task\n');

      expect(() => {
        git.fastForward(repo.root, onMain);
      }).toThrow(GitError);

      expect(repo.git('rev-parse', 'task')).toBe(onTask);
    });
  });

  describe('rebaseOnto', () => {
    /** main <- below (edits README) <- task (adds task.txt), with the task checked out; then README changes on main. */
    function stackTask(mainReadme: string): { main: string; below: string; task: string } {
      repo.git('checkout', '-q', '-b', 'below');
      const below = commitFile('README.md', 'below\n');
      repo.git('checkout', '-q', '-b', 'task');
      const task = commitFile('task.txt', 'task\n');
      repo.git('checkout', '-q', 'main');
      const main = commitFile('README.md', mainReadme);
      repo.git('checkout', '-q', 'task');

      return { main, below, task };
    }

    it('replays only the commits after upstream and moves no other branch', () => {
      const { main, below } = stackTask('squashed\n');
      repo.git('config', 'rebase.updateRefs', 'true');

      git.rebaseOnto(repo.root, { onto: main, upstream: below });

      expect(repo.git('rev-parse', 'task^')).toBe(main);
      expect(repo.git('diff', '--name-only', main, 'task')).toBe('task.txt');
      expect(repo.git('rev-parse', 'below')).toBe(below);
      expect(git.currentBranch(repo.root)).toBe('task');
    });

    it('throws GitError on a conflict and leaves the branch as it was', () => {
      const { main, task } = stackTask('conflicting\n');

      expect(() => {
        git.rebaseOnto(repo.root, { onto: main, upstream: 'below^' });
      }).toThrow(GitError);

      expect(git.currentBranch(repo.root)).toBe('task');
      expect(repo.git('rev-parse', 'HEAD')).toBe(task);
      expect(git.isClean(repo.root)).toBe(true);
    });

    it('throws GitError when the rebase cannot start', () => {
      const { main, below, task } = stackTask('squashed\n');
      repo.writeFile('README.md', 'in progress\n');

      expect(() => {
        git.rebaseOnto(repo.root, { onto: main, upstream: below });
      }).toThrow(GitError);

      expect(repo.git('rev-parse', 'HEAD')).toBe(task);
      expect(fs.readFileSync(path.join(repo.root, 'README.md'), 'utf8')).toBe('in progress\n');
    });
  });

  it('resets the checked-out branch and its files to a commit', () => {
    const before = repo.git('rev-parse', 'HEAD');
    commitFile('next.txt', 'next\n');

    git.resetHard(repo.root, before);

    expect(repo.git('rev-parse', 'main')).toBe(before);
    expect(fs.existsSync(path.join(repo.root, 'next.txt'))).toBe(false);
  });

  describe('replaceRemoteBranch', () => {
    function pushTask(): string {
      repo.addBareOrigin();
      repo.git('checkout', '-q', '-b', 'task');
      const pushed = commitFile('task.txt', 'task\n');
      repo.git('push', '-q', 'origin', 'task');

      return pushed;
    }

    function replace(expected: string): void {
      git.replaceRemoteBranch({ cwd: repo.root, remote: 'origin', branch: 'task', timeoutMs: 10_000, expected });
    }

    it('replaces the remote branch with HEAD', () => {
      const pushed = pushTask();
      repo.git('commit', '-q', '--amend', '-m', 'rewritten');

      replace(pushed);

      expect(repo.originGit('rev-parse', 'task')).toBe(repo.git('rev-parse', 'HEAD'));
    });

    it('throws GitError when the remote branch is not at the expected commit', () => {
      const pushed = pushTask();
      const stale = repo.git('rev-parse', 'main');
      repo.git('commit', '-q', '--amend', '-m', 'rewritten');

      expect(() => {
        replace(stale);
      }).toThrow(GitError);

      expect(repo.originGit('rev-parse', 'task')).toBe(pushed);
    });
  });

  describe('fetchBranch', () => {
    let worktreePath: string;

    beforeEach(() => {
      repo.addBareOrigin();
      worktreePath = path.join(repo.root, 'wt');
      git.addWorktree({ repoRoot: repo.root, worktreePath, branch: 'task', baseRef: 'main' });
    });

    function advanceOrigin(): string {
      repo.advanceOriginMain({ files: { 'next.txt': 'next\n' }, message: 'next' });

      return repo.originGit('rev-parse', 'main');
    }

    function fetchMain(options: { timeoutMs?: number; service?: CliGitService } = {}): string {
      const { timeoutMs = 10_000, service = git } = options;

      return service.fetchBranch({ cwd: worktreePath, remote: 'origin', branch: 'main', timeoutMs });
    }

    it('returns the newest remote commit and leaves the tracking ref alone', () => {
      const trackedBefore = repo.git('rev-parse', 'origin/main');
      const newest = advanceOrigin();

      expect(fetchMain()).toBe(newest);

      expect(repo.git('rev-parse', 'origin/main')).toBe(trackedBefore);
    });

    it('succeeds while another process holds the lock on the tracking ref', () => {
      const newest = advanceOrigin();
      fs.writeFileSync(path.join(repo.root, '.git', 'refs', 'remotes', 'origin', 'main.lock'), '');

      expect(fetchMain()).toBe(newest);
    });

    it('throws GitError when the remote does not exist', () => {
      repo.git('remote', 'remove', 'origin');

      expect(() => fetchMain()).toThrow(GitError);
    });

    it('throws GitError when the remote does not answer in time', async () => {
      const silent = net.createServer();
      await new Promise<void>(resolve => silent.listen(0, '127.0.0.1', resolve));
      const { port } = silent.address() as net.AddressInfo;
      repo.git('remote', 'set-url', 'origin', `git://127.0.0.1:${port}/x`);

      try {
        expect(() => fetchMain({ timeoutMs: 300 })).toThrow(GitError);
      } finally {
        await new Promise(resolve => silent.close(resolve));
      }
    });

    describe('over ssh', () => {
      /** A command that fails, for the sources that must lose to the one under test. */
      const UNUSED = 'false';
      let ssh: SshStub;

      beforeEach(() => {
        ssh = SshStub.create();
        repo.git('remote', 'set-url', 'origin', `ssh://host.invalid${repo.originDir}`);
      });

      afterEach(() => {
        ssh.remove();
      });

      /** Fetches origin's newest commit with only `env` naming an ssh command, and returns the args ssh got. */
      function fetchOverSsh(env: NodeJS.ProcessEnv = {}): string[] {
        const unset = { GIT_SSH_COMMAND: undefined, GIT_SSH: undefined, GIT_CONFIG_GLOBAL: '/dev/null' };
        const service = new CliGitService({ ...processEnvironment(), ...unset, ...env });
        const newest = advanceOrigin();

        expect(fetchMain({ service })).toBe(newest);

        return ssh.calls();
      }

      it('turns off prompts in plain ssh', () => {
        expect(fetchOverSsh({ PATH: ssh.path() })).toEqual([expect.stringMatching(/^-o BatchMode=yes /)]);
      });

      it('turns off prompts in the GIT_SSH program', () => {
        expect(fetchOverSsh({ GIT_SSH: ssh.program })).toEqual([expect.stringMatching(/^-o BatchMode=yes /)]);
      });

      it('keeps the arguments of core.sshCommand, which wins over GIT_SSH', () => {
        repo.git('config', 'core.sshCommand', `${ssh.program} -i configured-key`);

        expect(fetchOverSsh({ GIT_SSH: UNUSED })).toEqual([
          expect.stringMatching(/^-i configured-key -o BatchMode=yes /),
        ]);
      });

      it('keeps the arguments of GIT_SSH_COMMAND, which wins over core.sshCommand', () => {
        repo.git('config', 'core.sshCommand', UNUSED);
        const env = { GIT_SSH_COMMAND: `${ssh.program} -i env-key` };

        expect(fetchOverSsh(env)).toEqual([expect.stringMatching(/^-i env-key -o BatchMode=yes /)]);
      });
    });
  });

  it('tells whether a local branch exists', () => {
    repo.git('branch', 'b');

    expect(git.branchExists(repo.root, 'b')).toBe(true);
    expect(git.branchExists(repo.root, 'missing')).toBe(false);
  });

  it('prunes a worktree whose directory was deleted', () => {
    const worktreePath = path.join(repo.root, 'wt');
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

  it('knows whether the repo has a remote', () => {
    expect(git.hasAnyRemote(repo.root)).toBe(false);

    repo.addBareOrigin();

    expect(git.hasAnyRemote(repo.root)).toBe(true);
  });

  describe('readFileAt', () => {
    it('reads a file as it is at the commit, from a worktree too', () => {
      const commit = commitFile('conf/rules.yaml', 'a: 1\n\n');
      repo.writeFile('conf/rules.yaml', 'a: 2\n');

      expect(git.readFileAt(repo.root, { ref: commit, file: 'conf/rules.yaml' })).toBe('a: 1\n\n');
      expect(git.readFileAt(path.join(repo.root, 'conf'), { ref: commit, file: 'conf/rules.yaml' })).toBe('a: 1\n\n');
    });

    it('returns undefined when the commit lacks the file', () => {
      repo.writeFile('untracked.txt', 'new\n');

      expect(git.readFileAt(repo.root, { ref: 'main', file: 'untracked.txt' })).toBeUndefined();
    });

    it('throws GitError for an unknown ref', () => {
      expect(captureError(() => git.readFileAt(repo.root, { ref: 'nowhere', file: 'README.md' }))).toBeInstanceOf(
        GitError
      );
    });
  });

  describe('contentIds', () => {
    it('gives a committed file its blob id', () => {
      commitFiles({ 'conf/a.yaml': 'a: 1\n', 'b.txt': 'b\n' });

      expect(git.contentIds(repo.root, ['conf/a.yaml', 'b.txt'])).toEqual({
        'conf/a.yaml': repo.git('rev-parse', 'HEAD:conf/a.yaml'),
        'b.txt': repo.git('rev-parse', 'HEAD:b.txt'),
      });
    });

    it('gives an uncommitted edit a new id', () => {
      commitFile('a.txt', 'a\n');
      repo.writeFile('a.txt', 'changed\n');

      expect(git.contentIds(repo.root, ['a.txt'])['a.txt']).not.toBe(repo.git('rev-parse', 'HEAD:a.txt'));
    });

    it('marks a removed file deleted', () => {
      commitFile('a.txt', 'a\n');
      fs.rmSync(path.join(repo.root, 'a.txt'));

      expect(git.contentIds(repo.root, ['a.txt', 'README.md'])).toEqual({
        'a.txt': DELETED_CONTENT,
        'README.md': repo.git('rev-parse', 'HEAD:README.md'),
      });
    });

    it('returns nothing for no files', () => {
      expect(git.contentIds(repo.root, [])).toEqual({});
    });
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
