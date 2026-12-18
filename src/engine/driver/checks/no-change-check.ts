import fs from 'node:fs';

import type { DiffBases, GitService } from '../../../git/git-service.js';
import type { PullRequest, PullRequestService } from '../../../github/pull-request-service.js';
import type { FactoryPaths } from '../../../paths/factory-paths.js';
import type { TaskState } from '../../../tasks/task-state.js';

import { remoteBaseRef } from '../../../git/remote-base-ref.js';
import { TASK_REMOTE } from '../../../git/task-remote.js';
import { errorMessage } from '../../errors.js';
import { taskDiffBases } from './task-diff-bases.js';

export interface NoChangeCheckDeps {
  paths: FactoryPaths;
  baseBranch: string;
  git: GitService;
  pullRequests: Pick<PullRequestService, 'find'>;
}

/** Ending a task without a change deletes its worktree and branch, so a task that holds work may not end that way. */
export class NoChangeCheck {
  constructor(private readonly deps: NoChangeCheckDeps) {}

  /** The sentence for a branch with commits; undefined when it has none or is gone. */
  commitProblem(task: TaskState): string | undefined {
    return this.hasCommits(task)
      ? `${task.id} has commits on ${task.branch}; merge them, or run \`fac cancel ${task.id}\` to discard them`
      : undefined;
  }

  /**
   * Why the task cannot end without a change, as one sentence; undefined when it can. An open pull request comes first,
   * then commits, then uncommitted changes. When origin or gh cannot be read the task may not end either, and the
   * sentence closes with `retryAdvice`. Throws GitError.
   */
  async problem(task: TaskState, retryAdvice: string): Promise<string | undefined> {
    return (await this.pullRequestProblem(task, retryAdvice)) ?? this.commitProblem(task) ?? this.worktreeProblem(task);
  }

  private bases(task: TaskState): DiffBases {
    const { baseBranch, git, paths } = this.deps;
    const local = taskDiffBases(task, baseBranch);
    const remote = remoteBaseRef(git, paths.repoRoot, baseBranch);

    return remote === undefined ? local : [...local, remote];
  }

  /** Asks gh only about a branch that origin has, so a repo without gh can still end a task. */
  private async findPullRequest(task: TaskState): Promise<PullRequest | undefined> {
    const { git, pullRequests, paths } = this.deps;
    const { repoRoot } = paths;
    const { branch } = task;

    return git.remoteBranchExists({ repoRoot, remote: TASK_REMOTE, branch })
      ? await pullRequests.find({ branch, cwd: repoRoot })
      : undefined;
  }

  private hasCommits(task: TaskState): boolean {
    const { git, paths } = this.deps;
    if (!git.branchExists(paths.repoRoot, task.branch)) {
      return false;
    }
    const tip = git.revParse(paths.repoRoot, task.branch);

    return git.mergeBase(paths.repoRoot, task.branch, this.bases(task)) !== tip;
  }

  private async pullRequestProblem(task: TaskState, retryAdvice: string): Promise<string | undefined> {
    try {
      const pullRequest = await this.findPullRequest(task);

      return pullRequest?.state === 'OPEN'
        ? `${task.id} has an open pull request, #${pullRequest.number}; merge it, or run \`fac cancel ${task.id}\``
        : undefined;
    } catch (error) {
      const [reason] = errorMessage(error).split('\n');

      return `fac could not check ${task.id} for an open pull request: ${reason}; ${retryAdvice}`;
    }
  }

  private worktreeProblem(task: TaskState): string | undefined {
    const worktree = this.deps.paths.absolute(task.worktree);
    if (!fs.existsSync(worktree) || this.deps.git.isClean(worktree)) {
      return undefined;
    }

    return (
      `${task.id} has uncommitted changes in ${task.worktree}; commit and merge them, or run ` +
      `\`fac cancel ${task.id}\` to discard them`
    );
  }
}
