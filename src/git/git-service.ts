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

export interface DeleteBranchRequest {
  repoRoot: string;
  /** Short branch name, e.g. fac/T-001-add-login. */
  branch: string;
  /** true: `git branch -D` (deletes unmerged work). false: `git branch -d` (refuses unmerged). */
  force: boolean;
}

export interface DiffNoIndexRequest {
  cwd: string;
  /** Relative to cwd. A missing left side diffs as a new file. */
  left: string;
  /** Relative to cwd; must exist. */
  right: string;
  /** true: git's own colors (--color=always). false: plain text (--no-color). */
  color: boolean;
}

/** Thin wrapper over the git CLI. Implemented by CliGitService. Throws GitError on non-zero exit. */
export interface GitService {
  /** Root of the MAIN checkout even when cwd is inside a linked worktree (uses --git-common-dir). */
  mainRepoRoot(cwd: string): string;
  revParse(cwd: string, ref: string): string;
  addWorktree(request: AddWorktreeRequest): void;
  removeWorktree(request: RemoveWorktreeRequest): void;
  /** Throws GitError when the branch does not exist, is checked out, or is unmerged and force is false. */
  deleteBranch(request: DeleteBranchRequest): void;
  isClean(cwd: string): boolean;
  /**
   * `git diff --no-index --no-ext-diff -- <left> <right>` output, '' when the files are identical. Throws GitError
   * when git cannot diff them, e.g. a missing right side.
   */
  diffNoIndex(request: DiffNoIndexRequest): string;
}
