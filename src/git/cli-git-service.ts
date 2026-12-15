import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { FactoryError } from '../engine/errors.js';
import type {
  AddWorktreeRequest,
  DeleteBranchRequest,
  DiffNoIndexRequest,
  GitService,
  RemoveWorktreeRequest,
} from './git-service.js';

export class GitError extends FactoryError {
  constructor(
    readonly args: readonly string[],
    readonly stderr: string,
  ) {
    super(`git ${args.join(' ')} failed: ${stderr.trim() || 'no output'}`);
  }
}

export class CliGitService implements GitService {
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

  /**
   * Not through git(): exit 1 with output means the files differ, and the diff keeps its trailing newline. Git also
   * exits 1 when it cannot read a path, with nothing on stdout.
   */
  diffNoIndex(request: DiffNoIndexRequest): string {
    const left = fs.existsSync(path.resolve(request.cwd, request.left)) ? request.left : '/dev/null';
    const color = request.color ? '--color=always' : '--no-color';
    const args = ['diff', '--no-index', color, '--no-ext-diff', '--', left, request.right];
    try {
      execFileSync('git', args, { cwd: request.cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      return '';
    } catch (error) {
      const { status, stdout } = error as { status?: unknown; stdout?: unknown };
      if (status === 1 && typeof stdout === 'string' && stdout !== '') return stdout;
      throw new GitError(args, stderrOf(error));
    }
  }

  private git(cwd: string, args: string[]): string {
    try {
      return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    } catch (error) {
      throw new GitError(args, stderrOf(error));
    }
  }
}

function stderrOf(error: unknown): string {
  const stderr = (error as { stderr?: unknown }).stderr;
  if (typeof stderr === 'string' && stderr !== '') {
    return stderr;
  }
  return error instanceof Error ? error.message : String(error);
}
