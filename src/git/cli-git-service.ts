import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import type {
  AddWorktreeRequest,
  ContentId,
  DeleteBranchRequest,
  DiffBases,
  DiffNoIndexRequest,
  FetchBranchRequest,
  FileChange,
  GitService,
  RemoteBranchRequest,
  RemoveWorktreeRequest,
  ReplaceRemoteBranchRequest,
  UnifiedDiffRequest,
  WorktreeChanges,
} from './git-service.js';

import { GitError } from './git-error.js';
import { hashGitOutput } from './git-output-hash.js';
import { DELETED_CONTENT } from './git-service.js';

const execFileAsync = promisify(execFile);

const NUMSTAT = ['diff', '--numstat', '-z', '--no-renames'];

/** Spells out every setting a user's git config could change, because the output is parsed. */
const UNIFIED_DIFF = [
  ...['-c', 'core.quotePath=false', '-c', 'diff.suppressBlankEmpty=false'],
  ...['diff', '--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/'],
  ...['--find-renames', '--submodule=short', '-U3', '--inter-hunk-context=0'],
];

/** The full blob ids stand for the content of binary files, whose diff git does not print. */
const CONTENT_DIFF = [
  ...['diff', '--full-index', '-U0', '--no-color', '--no-ext-diff', '--no-textconv'],
  ...['--no-renames', '--submodule=short'],
];

const DIFF_MAX_BYTES = 64 * 1024 * 1024;

/**
 * Fill a throwaway index with HEAD plus intent-to-add entries for untracked files, so `git diff` against a commit
 * sees new files without touching the checkout's real index.
 */
const FILL_INTENT_TO_ADD_INDEX = [
  ['read-tree', 'HEAD'],
  ['add', '--all', '--intent-to-add'],
];

/** `git ls-remote --exit-code` exits 2 when no ref matches. */
const LS_REMOTE_NO_MATCH = 2;

/** Makes git fail instead of asking for credentials. ssh also asks on the terminal, which only BatchMode stops. */
const NO_PROMPT_ENV = { GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS_REQUIRE: 'never' };

interface GitRunOptions {
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  /** Bytes of output to accept; git fails past it. Defaults to Node's 1 MiB. */
  maxBuffer?: number;
}

type UncommittedChanges = Pick<WorktreeChanges, 'uncommitted' | 'uncommittedFingerprint'>;

interface StatusResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

/** Given several bases, merge-base treats them as one merged commit and so returns the closest shared commit. */
function mergeBaseArgs(ref: string, bases: DiffBases): string[] {
  return ['merge-base', ref, ...bases];
}

export class CliGitService implements GitService {
  /** `env` is the environment git runs in. */
  constructor(private readonly env: NodeJS.ProcessEnv) {}

  addWorktree(request: AddWorktreeRequest): void {
    this.git(request.repoRoot, ['worktree', 'add', '-b', request.branch, request.worktreePath, request.baseRef]);
  }

  branchExists(repoRoot: string, branch: string): boolean {
    return this.runForStatus(repoRoot, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).status === 0;
  }

  checkoutRoot(cwd: string): string {
    return this.git(cwd, ['rev-parse', '--path-format=absolute', '--show-toplevel']);
  }

  contentIds(cwd: string, files: readonly string[]): Record<string, ContentId> {
    const present = files.filter(file => existsSync(path.join(cwd, file)));
    const args = ['hash-object', '--', ...present];
    const ids = present.length === 0 ? [] : this.run(cwd, args).trim().split('\n');
    if (ids.length !== present.length) {
      throw new GitError(args, `printed ${ids.length} ids for ${present.length} files`);
    }
    const byFile = new Map(present.map((file, index) => [file, ids[index]]));

    return Object.fromEntries(files.map(file => [file, byFile.get(file) ?? DELETED_CONTENT]));
  }

  currentBranch(cwd: string): string | undefined {
    const branch = this.git(cwd, ['branch', '--show-current']);

    return branch === '' ? undefined : branch;
  }

  deleteBranch(request: DeleteBranchRequest): void {
    this.git(request.repoRoot, ['branch', request.force ? '-D' : '-d', request.branch]);
  }

  deleteRemoteBranch(request: RemoteBranchRequest): void {
    this.git(request.repoRoot, ['push', request.remote, '--delete', request.branch]);
  }

  /**
   * Not through git(): exit 1 with output means the files differ, and the diff keeps its trailing newline. Git also
   * exits 1 when it cannot read a path, with nothing on stdout.
   */
  diffNoIndex(request: DiffNoIndexRequest): string {
    const left = request.left ?? '/dev/null';
    const color = request.color ? '--color=always' : '--no-color';
    const args = ['diff', '--no-index', color, '--no-ext-diff', '--', left, request.right];
    try {
      execFileSync('git', args, {
        cwd: request.cwd,
        env: this.env,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      return '';
    } catch (error) {
      const { status, stdout } = error as { status?: unknown; stdout?: unknown };
      if (status === 1 && typeof stdout === 'string' && stdout !== '') {
        return stdout;
      }
      throw new GitError(args, stderrOf(error));
    }
  }

  fastForward(cwd: string, commit: string): void {
    this.git(cwd, ['merge', '--ff-only', '--quiet', commit]);
  }

  /**
   * The empty --refmap keeps the configured refspec from updating the tracking ref, whose lock parallel fetches from
   * other worktrees would race for. FETCH_HEAD is per worktree.
   */
  fetchBranch(request: FetchBranchRequest): string {
    const { cwd, remote, branch, timeoutMs } = request;
    const args = ['fetch', '--quiet', '--no-tags', '--refmap=', remote, `refs/heads/${branch}`];
    this.run(cwd, args, { env: this.noPromptEnv(cwd), timeoutMs });

    return this.revParse(cwd, 'FETCH_HEAD');
  }

  forkPoint(cwd: string, ref: string): string | undefined {
    const { status, stdout } = this.runForStatus(cwd, ['merge-base', '--fork-point', ref, 'HEAD']);

    return status === 0 ? stdout.trim() : undefined;
  }

  hasAnyRemote(cwd: string): boolean {
    return this.git(cwd, ['remote']) !== '';
  }

  hasBeenAt(cwd: string, { branch, commit }: { branch: string; commit: string }): boolean {
    const { status, stdout } = this.runForStatus(cwd, ['rev-list', '--walk-reflogs', `refs/heads/${branch}`]);

    return status === 0 && stdout.split('\n').includes(commit);
  }

  isAncestor(cwd: string, range: { ancestor: string; descendant: string }): boolean {
    return this.git(cwd, ['rev-list', '--count', range.ancestor, `^${range.descendant}`]) === '0';
  }

  isClean(cwd: string): boolean {
    return this.git(cwd, ['status', '--porcelain']) === '';
  }

  listFiles(cwd: string, pathspec: string): string[] {
    const args = ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', pathspec];

    const files = this.run(cwd, args)
      .split('\0')
      .filter(file => file !== '');

    return [...new Set(files)].toSorted();
  }

  mainRepoRoot(cwd: string): string {
    const commonDir = this.git(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']);

    return path.dirname(commonDir);
  }

  mergeBase(cwd: string, ref: string, bases: DiffBases): string {
    return this.git(cwd, mergeBaseArgs(ref, bases));
  }

  pruneWorktrees(repoRoot: string): void {
    this.git(repoRoot, ['worktree', 'prune']);
  }

  readFileAt(cwd: string, { ref, file }: { ref: string; file: string }): string | undefined {
    if (this.run(cwd, ['ls-tree', '--full-tree', '--name-only', '-z', ref, '--', file]) === '') {
      return undefined;
    }

    return this.run(cwd, ['cat-file', 'blob', `${ref}:${file}`]);
  }

  rebaseOnto(cwd: string, { onto, upstream }: { onto: string; upstream: string }): void {
    const settings = ['-c', 'rebase.updateRefs=false', '-c', 'rebase.autoSquash=false'];
    try {
      this.git(cwd, [...settings, 'rebase', '--onto', onto, upstream]);
    } catch (error) {
      if (this.isRebasing(cwd)) {
        this.git(cwd, ['rebase', '--abort']);
      }
      throw error;
    }
  }

  remoteBranchExists(request: RemoteBranchRequest): boolean {
    if (!this.hasRemote(request.repoRoot, request.remote)) {
      return false;
    }
    const args = ['ls-remote', '--exit-code', '--heads', request.remote, `refs/heads/${request.branch}`];
    const result = this.runForStatus(request.repoRoot, args, request.timeoutMs);
    if (result.status === 0) {
      return true;
    }
    if (result.status === LS_REMOTE_NO_MATCH) {
      return false;
    }
    throw new GitError(args, result.stderr);
  }

  removeWorktree(request: RemoveWorktreeRequest): void {
    const force = request.force ? ['--force'] : [];
    this.git(request.repoRoot, ['worktree', 'remove', ...force, request.worktreePath]);
  }

  replaceRemoteBranch(request: ReplaceRemoteBranchRequest): void {
    const { cwd, remote, branch, timeoutMs, expected } = request;
    const ref = `refs/heads/${branch}`;
    const args = ['push', '--quiet', `--force-with-lease=${ref}:${expected}`, remote, `HEAD:${ref}`];
    this.run(cwd, args, { env: this.noPromptEnv(cwd), timeoutMs });
  }

  resetHard(cwd: string, commit: string): void {
    this.git(cwd, ['reset', '--hard', '--quiet', commit]);
  }

  revParse(cwd: string, ref: string): string {
    return this.git(cwd, ['rev-parse', '--verify', `${ref}^{commit}`]);
  }

  setTrackingBranch(cwd: string, input: { remote: string; branch: string; commit: string }): void {
    this.git(cwd, ['update-ref', `refs/remotes/${input.remote}/${input.branch}`, input.commit]);
  }

  async unifiedDiff({ cwd, from, to }: UnifiedDiffRequest): Promise<string> {
    const maxBuffer = DIFF_MAX_BYTES;
    if (to.kind === 'commit') {
      return this.runAsync(cwd, [...UNIFIED_DIFF, from, to.ref, '--'], { maxBuffer });
    }

    return this.withIntentToAddIndex(cwd, env => this.runAsync(cwd, [...UNIFIED_DIFF, from, '--'], { env, maxBuffer }));
  }

  async worktreeChanges(cwd: string, bases: DiffBases): Promise<WorktreeChanges> {
    const sharedCommit = (await this.runAsync(cwd, mergeBaseArgs('HEAD', bases))).trim();

    return {
      committed: parseNumStat(await this.runAsync(cwd, [...NUMSTAT, sharedCommit, 'HEAD'])),
      ...(await this.uncommittedChanges(cwd)),
    };
  }

  private execOptions(cwd: string, { timeoutMs, ...options }: GitRunOptions) {
    return { env: this.env, ...options, cwd, timeout: timeoutMs, encoding: 'utf8' as const };
  }

  private git(cwd: string, args: string[]): string {
    return this.run(cwd, args).trim();
  }

  private hasRemote(repoRoot: string, remote: string): boolean {
    return this.git(repoRoot, ['remote']).split('\n').includes(remote);
  }

  private isRebasing(cwd: string): boolean {
    return ['rebase-merge', 'rebase-apply'].some(name =>
      existsSync(this.git(cwd, ['rev-parse', '--path-format=absolute', '--git-path', name]))
    );
  }

  private noPromptEnv(cwd: string): NodeJS.ProcessEnv {
    return { ...this.env, ...NO_PROMPT_ENV, GIT_SSH_COMMAND: `${this.sshCommand(cwd)} -o BatchMode=yes` };
  }

  private run(cwd: string, args: string[], options: GitRunOptions = {}): string {
    try {
      return execFileSync('git', args, {
        ...this.execOptions(cwd, options),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      throw new GitError(args, stderrOf(error));
    }
  }

  private async runAsync(cwd: string, args: string[], options: GitRunOptions = {}): Promise<string> {
    try {
      const { stdout } = await execFileAsync('git', args, this.execOptions(cwd, options));

      return stdout;
    } catch (error) {
      throw new GitError(args, stderrOf(error));
    }
  }

  private runForStatus(cwd: string, args: string[], timeoutMs?: number): StatusResult {
    const guarded = timeoutMs === undefined ? {} : { env: this.noPromptEnv(cwd), timeout: timeoutMs };

    const result = spawnSync('git', args, {
      cwd,
      env: this.env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      ...guarded,
    });

    if (result.error !== undefined) {
      throw new GitError(args, result.error.message);
    }

    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
  }

  /** The shell command git would run for ssh, in git's order of precedence. */
  private sshCommand(cwd: string): string {
    const { GIT_SSH_COMMAND, GIT_SSH } = this.env;
    const configured = GIT_SSH_COMMAND || this.git(cwd, ['config', '--default', '', '--get', 'core.sshCommand']);
    if (configured !== '') {
      return configured;
    }

    return GIT_SSH ? '"$GIT_SSH"' : 'ssh';
  }

  private uncommittedChanges(cwd: string): Promise<UncommittedChanges> {
    return this.withIntentToAddIndex(cwd, async env => {
      const uncommitted = parseNumStat(await this.runAsync(cwd, [...NUMSTAT, 'HEAD'], { env }));
      if (uncommitted.length === 0) {
        return { uncommitted };
      }

      return {
        uncommitted,
        uncommittedFingerprint: await hashGitOutput([...CONTENT_DIFF, 'HEAD', '--'], { cwd, env }),
      };
    });
  }

  /** Runs `read` with a throwaway index of HEAD plus intent-to-add entries; removes the index directory afterwards. */
  private async withIntentToAddIndex<T>(cwd: string, read: (env: NodeJS.ProcessEnv) => Promise<T>): Promise<T> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fac-index-'));
    const env = { ...this.env, GIT_INDEX_FILE: path.join(dir, 'index') };
    try {
      for (const args of FILL_INTENT_TO_ADD_INDEX) {
        await this.runAsync(cwd, args, { env });
      }

      return await read(env);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
}

/** `git diff --numstat -z --no-renames` output: `<added>\t<deleted>\t<path>\0` per file; binary files show `-`. */
export function parseNumStat(output: string): FileChange[] {
  return output.split('\0').flatMap((record): FileChange[] => {
    const [added, deleted, ...rest] = record.split('\t');
    if (added === undefined || deleted === undefined || rest.length === 0) {
      return [];
    }

    return [{ path: rest.join('\t'), insertions: lineCount(added), deletions: lineCount(deleted) }];
  });
}

function lineCount(field: string): number {
  return field === '-' ? 0 : Number(field);
}

function stderrOf(error: unknown): string {
  const stderr = (error as { stderr?: unknown }).stderr;
  if (typeof stderr === 'string' && stderr !== '') {
    return stderr;
  }

  return error instanceof Error ? error.message : String(error);
}
