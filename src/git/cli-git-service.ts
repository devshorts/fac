import { execFile, execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { GitError } from './git-error.js';
import type {
  AddWorktreeRequest,
  DeleteBranchRequest,
  DiffBases,
  DiffNoIndexRequest,
  FetchBranchRequest,
  FileChange,
  GitService,
  RemoteBranchRequest,
  RemoveWorktreeRequest,
  WorktreeChanges,
} from './git-service.js';

const execFileAsync = promisify(execFile);

const NUMSTAT = ['diff', '--numstat', '-z', '--no-renames'];

/** `git ls-remote --exit-code` exits 2 when no ref matches. */
const LS_REMOTE_NO_MATCH = 2;

/** Makes git fail instead of asking for credentials. ssh also asks on the terminal, which only BatchMode stops. */
const NO_PROMPT_ENV = { GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS_REQUIRE: 'never' };

interface GitRunOptions {
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}

export class CliGitService implements GitService {
  /** `env` is the environment git runs in. */
  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {}

  mainRepoRoot(cwd: string): string {
    const commonDir = this.git(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
    return path.dirname(commonDir);
  }

  revParse(cwd: string, ref: string): string {
    return this.git(cwd, ['rev-parse', '--verify', `${ref}^{commit}`]);
  }

  addWorktree(request: AddWorktreeRequest): void {
    this.git(request.repoRoot, ['worktree', 'add', '-b', request.branch, request.worktreePath, request.baseRef]);
  }

  removeWorktree(request: RemoveWorktreeRequest): void {
    const force = request.force ? ['--force'] : [];
    this.git(request.repoRoot, ['worktree', 'remove', ...force, request.worktreePath]);
  }

  deleteBranch(request: DeleteBranchRequest): void {
    this.git(request.repoRoot, ['branch', request.force ? '-D' : '-d', request.branch]);
  }

  isClean(cwd: string): boolean {
    return this.git(cwd, ['status', '--porcelain']) === '';
  }

  currentBranch(cwd: string): string | undefined {
    const branch = this.git(cwd, ['branch', '--show-current']);
    return branch === '' ? undefined : branch;
  }

  /**
   * The empty --refmap keeps the configured refspec from updating the tracking ref, whose lock parallel fetches from
   * other worktrees would race for. FETCH_HEAD is per worktree.
   */
  fetchBranch(request: FetchBranchRequest): string {
    const { cwd, remote, branch, timeoutMs } = request;
    const args = ['fetch', '--quiet', '--no-tags', '--refmap=', remote, `refs/heads/${branch}`];
    const env = { ...this.env, ...NO_PROMPT_ENV, GIT_SSH_COMMAND: `${this.sshCommand(cwd)} -o BatchMode=yes` };
    this.run(cwd, args, { env, timeoutMs });
    return this.revParse(cwd, 'FETCH_HEAD');
  }

  isAncestor(cwd: string, range: { ancestor: string; descendant: string }): boolean {
    return this.git(cwd, ['rev-list', '--count', range.ancestor, `^${range.descendant}`]) === '0';
  }

  fastForward(cwd: string, commit: string): void {
    this.git(cwd, ['merge', '--ff-only', '--quiet', commit]);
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
      execFileSync('git', args, { cwd: request.cwd, env: this.env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      return '';
    } catch (error) {
      const { status, stdout } = error as { status?: unknown; stdout?: unknown };
      if (status === 1 && typeof stdout === 'string' && stdout !== '') return stdout;
      throw new GitError(args, stderrOf(error));
    }
  }

  /** Given several bases, merge-base treats them as one merged commit and so returns the closest shared commit. */
  async worktreeChanges(cwd: string, bases: DiffBases): Promise<WorktreeChanges> {
    const sharedCommit = (await this.runAsync(cwd, ['merge-base', 'HEAD', ...bases])).trim();
    return {
      committed: parseNumStat(await this.runAsync(cwd, [...NUMSTAT, sharedCommit, 'HEAD'])),
      uncommitted: await this.uncommittedChanges(cwd),
    };
  }

  /**
   * A throwaway index holds HEAD plus intent-to-add entries for untracked files, so `git diff HEAD` sees new
   * files without touching the checkout's real index.
   */
  private async uncommittedChanges(cwd: string): Promise<FileChange[]> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fac-index-'));
    const env = { ...this.env, GIT_INDEX_FILE: path.join(dir, 'index') };
    try {
      await this.runAsync(cwd, ['read-tree', 'HEAD'], env);
      await this.runAsync(cwd, ['add', '--all', '--intent-to-add'], env);
      return parseNumStat(await this.runAsync(cwd, [...NUMSTAT, 'HEAD'], env));
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }

  branchExists(repoRoot: string, branch: string): boolean {
    return this.runForStatus(repoRoot, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).status === 0;
  }

  pruneWorktrees(repoRoot: string): void {
    this.git(repoRoot, ['worktree', 'prune']);
  }

  remoteBranchExists(request: RemoteBranchRequest): boolean {
    if (!this.hasRemote(request.repoRoot, request.remote)) return false;
    const args = ['ls-remote', '--exit-code', '--heads', request.remote, `refs/heads/${request.branch}`];
    const result = this.runForStatus(request.repoRoot, args);
    if (result.status === 0) return true;
    if (result.status === LS_REMOTE_NO_MATCH) return false;
    throw new GitError(args, result.stderr);
  }

  deleteRemoteBranch(request: RemoteBranchRequest): void {
    this.git(request.repoRoot, ['push', request.remote, '--delete', request.branch]);
  }

  /** The shell command git would run for ssh, in git's order of precedence. */
  private sshCommand(cwd: string): string {
    const { GIT_SSH_COMMAND, GIT_SSH } = this.env;
    const configured = GIT_SSH_COMMAND || this.git(cwd, ['config', '--default', '', '--get', 'core.sshCommand']);
    if (configured !== '') return configured;
    return GIT_SSH ? '"$GIT_SSH"' : 'ssh';
  }

  private hasRemote(repoRoot: string, remote: string): boolean {
    return this.git(repoRoot, ['remote']).split('\n').includes(remote);
  }

  private runForStatus(cwd: string, args: string[]): { status: number | null; stderr: string } {
    const result = spawnSync('git', args, { cwd, env: this.env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    if (result.error !== undefined) throw new GitError(args, result.error.message);
    return { status: result.status, stderr: result.stderr };
  }

  private git(cwd: string, args: string[]): string {
    return this.run(cwd, args).trim();
  }

  private run(cwd: string, args: string[], options: GitRunOptions = {}): string {
    const { env = this.env, timeoutMs } = options;
    try {
      return execFileSync('git', args, { cwd, env, timeout: timeoutMs, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      throw new GitError(args, stderrOf(error));
    }
  }

  private async runAsync(cwd: string, args: string[], env = this.env): Promise<string> {
    try {
      const { stdout } = await execFileAsync('git', args, { cwd, env, encoding: 'utf8' });
      return stdout;
    } catch (error) {
      throw new GitError(args, stderrOf(error));
    }
  }
}

/** `git diff --numstat -z --no-renames` output: `<added>\t<deleted>\t<path>\0` per file; binary files show `-`. */
export function parseNumStat(output: string): FileChange[] {
  return output.split('\0').flatMap((record): FileChange[] => {
    const [added, deleted, ...rest] = record.split('\t');
    if (added === undefined || deleted === undefined || rest.length === 0) return [];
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
