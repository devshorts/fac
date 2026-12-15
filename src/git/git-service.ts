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
  /** Relative to cwd. Absent: right diffs as a new file. */
  left?: string;
  /** Relative to cwd; must exist. */
  right: string;
  /** true: git's own colors (--color=always). false: plain text (--no-color). */
  color: boolean;
}

export interface RemoteBranchRequest {
  repoRoot: string;
  /** Remote name, e.g. origin. */
  remote: string;
  /** Short branch name, e.g. fac/T-001-add-login. */
  branch: string;
}

/**
 * Thin wrapper over the git CLI. Implemented by CliGitService. Throws GitError on non-zero exit; async methods
 * reject with it.
 */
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
  /**
   * Committed and uncommitted changes of the checkout at cwd against `base` (a ref). Leaves the real index alone and
   * never blocks the event loop on git.
   */
  worktreeChanges(cwd: string, base: string): Promise<WorktreeChanges>;
  /** Whether refs/heads/<branch> exists locally. */
  branchExists(repoRoot: string, branch: string): boolean;
  /** Drops worktree records whose directory no longer exists (`git worktree prune`). */
  pruneWorktrees(repoRoot: string): void;
  /** False when the remote is not configured or has no such branch; throws GitError when the remote cannot be read. */
  remoteBranchExists(request: RemoteBranchRequest): boolean;
  /** `git push <remote> --delete <branch>`. */
  deleteRemoteBranch(request: RemoteBranchRequest): void;
}

/** One file of a numstat diff. Binary files count 0 insertions and 0 deletions. */
export interface FileChange {
  /** Relative to the worktree root. */
  readonly path: string;
  readonly insertions: number;
  readonly deletions: number;
}

/** A task branch's changes, split by whether they are committed yet. */
export interface WorktreeChanges {
  /** Files changed between the merge base of `base` and HEAD, and HEAD. */
  readonly committed: readonly FileChange[];
  /** Files changed between HEAD and the working tree, untracked files included (ignored files excluded). */
  readonly uncommitted: readonly FileChange[];
}
