import type { DiffBases, GitService, UnifiedDiffRequest } from './git-service.js';

import { FactoryError } from '../engine/errors.js';
import { buildChangeSet, type ChangeSet, changeSetOf } from './change-set.js';
import { TASK_REMOTE } from './task-remote.js';
import { type DiffFile, parseUnifiedDiff } from './unified-diff.js';

const SHORT_SHA = 8;

export interface ChangedFilesRequest {
  /** Absolute path; undefined when the worktree is gone. */
  readonly worktree: string | undefined;
  /** The main checkout, where a kept branch is read from. */
  readonly repoRoot: string;
  readonly branch: string;
  /** The commit the branch was cut from or last moved to. It can be newer than the local remote-tracking ref. */
  readonly baseRef: string;
  /** undefined: compare against baseRef alone. */
  readonly baseBranch: string | undefined;
}

/** Runs the git diffs behind a ChangeSet. Rejects with GitError when git fails. */
export class ChangedFilesReader {
  constructor(private readonly git: Pick<GitService, 'mergeBase' | 'revParse' | 'unifiedDiff'>) {}

  async read(request: ChangedFilesRequest): Promise<ChangeSet> {
    return request.worktree === undefined ? this.readBranch(request) : this.readWorktree(request.worktree, request);
  }

  /**
   * The merge base leaves out base commits the branch was rebased onto. Once the base branch contains the whole
   * branch, the merge base is the tip itself and would hide the task's work, so the cut commit stands in.
   */
  private branchBase(tip: string, { repoRoot, baseRef, baseBranch }: ChangedFilesRequest): string {
    const upstream = this.upstreamOf(repoRoot, baseBranch);
    const base = this.git.mergeBase(repoRoot, tip, basesOf(upstream, baseRef));

    return base === tip ? baseRef : base;
  }

  private async diff(request: UnifiedDiffRequest): Promise<DiffFile[]> {
    return parseUnifiedDiff(await this.git.unifiedDiff(request));
  }

  private async readBranch(request: ChangedFilesRequest): Promise<ChangeSet> {
    const { repoRoot, branch } = request;
    const tip = this.resolve(repoRoot, branch);
    if (tip === undefined) {
      return changeSetOf({ kind: 'gone' }, []);
    }

    const committed = await this.diff({
      cwd: repoRoot,
      from: this.branchBase(tip, request),
      to: { kind: 'commit', ref: tip },
    });

    return buildChangeSet({ kind: 'branch', branch }, { full: committed, committed, uncommitted: [] });
  }

  private async readWorktree(worktree: string, request: ChangedFilesRequest): Promise<ChangeSet> {
    const upstream = this.upstreamOf(worktree, request.baseBranch);
    const from = this.git.mergeBase(worktree, 'HEAD', basesOf(upstream, request.baseRef));
    const base = upstream ?? request.baseRef.slice(0, SHORT_SHA);

    // One after another: in parallel, a failed diff would reject while the others still read the worktree.
    return buildChangeSet(
      { kind: 'worktree', base },
      {
        full: await this.diff({ cwd: worktree, from, to: { kind: 'worktree' } }),
        committed: await this.diff({ cwd: worktree, from, to: { kind: 'commit', ref: 'HEAD' } }),
        uncommitted: await this.diff({ cwd: worktree, from: 'HEAD', to: { kind: 'worktree' } }),
      }
    );
  }

  private resolve(cwd: string, ref: string): string | undefined {
    try {
      return this.git.revParse(cwd, ref);
    } catch (error) {
      if (error instanceof FactoryError) {
        return undefined;
      }
      throw error;
    }
  }

  /** The remote-tracking ref of the base branch when it exists. */
  private upstreamOf(cwd: string, baseBranch: string | undefined): string | undefined {
    if (baseBranch === undefined) {
      return undefined;
    }
    const upstream = `${TASK_REMOTE}/${baseBranch}`;

    return this.resolve(cwd, upstream) === undefined ? undefined : upstream;
  }
}

function basesOf(upstream: string | undefined, baseRef: string): DiffBases {
  return upstream === undefined ? [baseRef] : [upstream, baseRef];
}
