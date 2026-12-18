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
  /** Milliseconds; when set, git never prompts and is killed after this, and the call throws GitError. */
  timeoutMs?: number;
}

export interface FetchBranchRequest {
  /** Checkout whose FETCH_HEAD receives the result. */
  cwd: string;
  remote: string;
  /** Short branch name on the remote, e.g. main. */
  branch: string;
  /** Milliseconds; git is killed after this and the call throws GitError. */
  timeoutMs: number;
}

export interface ReplaceRemoteBranchRequest extends FetchBranchRequest {
  /** Commit the remote branch must still be at. */
  expected: string;
}

/** The git blob id of a file's working-tree content, or DELETED_CONTENT for a file absent from the working tree. */
export type ContentId = string;

export const DELETED_CONTENT: ContentId = 'deleted';

/** Refs to compare a checkout with; at least one. */
export type DiffBases = readonly [string, ...string[]];

/** The new side of a diff: a commit, or the checkout with its uncommitted edits and untracked files (not ignored ones). */
export type DiffTarget = { readonly kind: 'commit'; readonly ref: string } | { readonly kind: 'worktree' };

export interface UnifiedDiffRequest {
  readonly cwd: string;
  /** Commit-ish of the old side. */
  readonly from: string;
  readonly to: DiffTarget;
}

/**
 * Thin wrapper over the git CLI. Implemented by CliGitService. Throws GitError on non-zero exit; async methods
 * reject with it.
 */
export interface GitService {
  /** Root of the MAIN checkout even when cwd is inside a linked worktree (uses --git-common-dir). */
  mainRepoRoot(cwd: string): string;
  /** Root of the checkout that holds cwd; a linked worktree's own root. */
  checkoutRoot(cwd: string): string;
  /** Tracked and untracked, not ignored, files that match a git pathspec, relative to cwd, sorted, each once. */
  listFiles(cwd: string, pathspec: string): string[];
  revParse(cwd: string, ref: string): string;
  /**
   * Content of `file`, relative to the repo root, at the commit `ref`; undefined when that commit lacks it. Throws
   * GitError for an unknown ref.
   */
  readFileAt(cwd: string, at: { ref: string; file: string }): string | undefined;
  /** File, relative to cwd -> ContentId of its working-tree content, through the repo's filters (git hash-object). */
  contentIds(cwd: string, files: readonly string[]): Record<string, ContentId>;
  addWorktree(request: AddWorktreeRequest): void;
  removeWorktree(request: RemoveWorktreeRequest): void;
  /** Throws GitError when the branch does not exist, is checked out, or is unmerged and force is false. */
  deleteBranch(request: DeleteBranchRequest): void;
  isClean(cwd: string): boolean;
  /** Short name of the checked-out branch; undefined on a detached HEAD. */
  currentBranch(cwd: string): string | undefined;
  /** Fetches one branch, never prompts, updates no ref but FETCH_HEAD. Returns the fetched commit sha. */
  fetchBranch(request: FetchBranchRequest): string;
  /** True when `ancestor` is reachable from `descendant` (equal commits included). */
  isAncestor(cwd: string, range: { ancestor: string; descendant: string }): boolean;
  /** The newest commit `ref` has been at, by its reflog, that HEAD contains; undefined when there is none or no such ref. */
  forkPoint(cwd: string, ref: string): string | undefined;
  /** Whether the reflog of refs/heads/<branch> has `commit`. */
  hasBeenAt(cwd: string, at: { branch: string; commit: string }): boolean;
  /** Sets refs/remotes/<remote>/<branch>, so that a later --force-with-lease expects `commit`. */
  setTrackingBranch(cwd: string, input: { remote: string; branch: string; commit: string }): void;
  /** Moves the checked-out branch forward to `commit`. Throws GitError when that is not a fast-forward. */
  fastForward(cwd: string, commit: string): void;
  /**
   * Replays upstream..HEAD of the checked-out branch onto `onto`. Throws GitError with the branch as it was, e.g. on a
   * conflict.
   */
  rebaseOnto(cwd: string, range: { onto: string; upstream: string }): void;
  /** Puts the checked-out branch and its files at `commit`; drops uncommitted changes and later commits. */
  resetHard(cwd: string, commit: string): void;
  /** Pushes HEAD over the remote branch only while that is at `expected`; never prompts. Throws GitError. */
  replaceRemoteBranch(request: ReplaceRemoteBranchRequest): void;
  /**
   * `git diff --no-index --no-ext-diff -- <left> <right>` output, '' when the files are identical. Throws GitError
   * when git cannot diff them, e.g. a missing right side.
   */
  diffNoIndex(request: DiffNoIndexRequest): string;
  /**
   * Committed and uncommitted changes of the checkout at cwd against `bases`. Leaves the real index alone and never
   * blocks the event loop on git.
   */
  worktreeChanges(cwd: string, bases: DiffBases): Promise<WorktreeChanges>;
  /** Whether refs/heads/<branch> exists locally. */
  branchExists(repoRoot: string, branch: string): boolean;
  /** Whether the repo has at least one git remote. Throws GitError when cwd is not in a repo. */
  hasAnyRemote(cwd: string): boolean;
  /** Drops worktree records whose directory no longer exists (`git worktree prune`). */
  pruneWorktrees(repoRoot: string): void;
  /** False when the remote is not configured or has no such branch; throws GitError when the remote cannot be read. */
  remoteBranchExists(request: RemoteBranchRequest): boolean;
  /** `git push <remote> --delete <branch>`. */
  deleteRemoteBranch(request: RemoteBranchRequest): void;
  /**
   * The commit closest to `ref` that it shares with any of `bases`. Throws GitError when a ref does not exist or they
   * share no history.
   */
  mergeBase(cwd: string, ref: string, bases: DiffBases): string;
  /**
   * `git diff` text with a/ and b/ prefixes, three context lines and renames detected, whatever the user's git config
   * says; '' when the sides are equal. Leaves the real index alone. Never blocks the event loop on git. Rejects with
   * GitError.
   */
  unifiedDiff(request: UnifiedDiffRequest): Promise<string>;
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
  /** Files changed since the commit closest to HEAD that HEAD shares with any of the bases. */
  readonly committed: readonly FileChange[];
  /** Files changed between HEAD and the working tree, untracked files included (ignored files excluded). */
  readonly uncommitted: readonly FileChange[];
  /**
   * sha256 (hex) that changes with the content of the uncommitted files, also when their line counts stay equal. Absent
   * when there are none.
   */
  readonly uncommittedFingerprint?: string;
}
