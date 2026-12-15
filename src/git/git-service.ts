export interface AddWorktreeRequest {
  repoRoot: string;
  worktreePath: string;
  branch: string;
  baseRef: string;
}

export interface RemoveWorktreeRequest {
  repoRoot: string;
  worktreePath: string;
  force: boolean;
}

/** Thin wrapper over the git CLI. Implemented by CliGitService. Throws GitError on non-zero exit. */
export interface GitService {
  /** Root of the MAIN checkout even when cwd is inside a linked worktree (uses --git-common-dir). */
  mainRepoRoot(cwd: string): string;
  revParse(cwd: string, ref: string): string;
  addWorktree(request: AddWorktreeRequest): void;
  removeWorktree(request: RemoveWorktreeRequest): void;
  isClean(cwd: string): boolean;
}
