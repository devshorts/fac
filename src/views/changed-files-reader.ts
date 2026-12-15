import { FactoryError } from '../engine/errors.js';
import type { GitService } from '../git/git-service.js';
import { parseUnifiedDiff, type DiffFile } from '../git/unified-diff.js';
import { buildChangeSet, type ChangeSet } from './changed-files.js';

const SHORT_SHA = 8;

export interface ChangedFilesRequest {
  /** Absolute path; undefined when the worktree is gone. */
  readonly worktree: string | undefined;
  /** The main checkout, where a kept branch is read from. */
  readonly repoRoot: string;
  readonly branch: string;
  /** The commit the branch was cut from. */
  readonly baseRef: string;
  /** undefined: compare against baseRef. */
  readonly baseBranch: string | undefined;
}

/** Runs the git diffs behind a ChangeSet. Throws GitError when git fails. */
export class ChangedFilesReader {
  constructor(private readonly git: Pick<GitService, 'mergeBase' | 'unifiedDiff' | 'revParse'>) {}

  read(request: ChangedFilesRequest): ChangeSet {
    return request.worktree === undefined ? this.readBranch(request) : this.readWorktree(request.worktree, request);
  }

  private readWorktree(worktree: string, request: ChangedFilesRequest): ChangeSet {
    const upstream = this.upstreamOf(worktree, request.baseBranch);
    const from = upstream === undefined ? request.baseRef : this.git.mergeBase(worktree, 'HEAD', upstream);
    const base = upstream ?? request.baseRef.slice(0, SHORT_SHA);
    return buildChangeSet(
      { kind: 'worktree', base },
      {
        full: parseUnifiedDiff(this.git.unifiedDiff({ cwd: worktree, from, to: { kind: 'worktree' } })),
        committed: this.commitDiff(worktree, from, 'HEAD'),
        uncommitted: parseUnifiedDiff(this.git.unifiedDiff({ cwd: worktree, from: 'HEAD', to: { kind: 'worktree' } })),
      },
    );
  }

  private readBranch(request: ChangedFilesRequest): ChangeSet {
    const { repoRoot, branch } = request;
    const tip = this.resolve(repoRoot, branch);
    if (tip === undefined) return buildChangeSet({ kind: 'gone' }, { full: [], committed: [], uncommitted: [] });

    const committed = this.commitDiff(repoRoot, this.branchBase(tip, request), tip);
    return buildChangeSet({ kind: 'branch', branch }, { full: committed, committed, uncommitted: [] });
  }

  /**
   * The merge base leaves out base commits the branch was rebased onto. Once the base branch contains the whole
   * branch, the merge base is the tip itself and would hide the task's work, so the cut commit stands in.
   */
  private branchBase(tip: string, { repoRoot, baseRef, baseBranch }: ChangedFilesRequest): string {
    const upstream = this.upstreamOf(repoRoot, baseBranch);
    const base = upstream === undefined ? baseRef : this.git.mergeBase(repoRoot, tip, upstream);
    return base === tip ? baseRef : base;
  }

  private commitDiff(cwd: string, from: string, ref: string): DiffFile[] {
    return parseUnifiedDiff(this.git.unifiedDiff({ cwd, from, to: { kind: 'commit', ref } }));
  }

  /** `origin/<baseBranch>` when it exists. */
  private upstreamOf(cwd: string, baseBranch: string | undefined): string | undefined {
    if (baseBranch === undefined) return undefined;
    const upstream = `origin/${baseBranch}`;
    return this.resolve(cwd, upstream) === undefined ? undefined : upstream;
  }

  private resolve(cwd: string, ref: string): string | undefined {
    try {
      return this.git.revParse(cwd, ref);
    } catch (error) {
      if (error instanceof FactoryError) return undefined;
      throw error;
    }
  }
}
