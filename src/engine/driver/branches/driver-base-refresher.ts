import type { TaskState } from '../../../tasks/task-state.js';

import { GitError } from '../../../git/git-error.js';
import { TASK_REMOTE } from '../../../git/task-remote.js';
import { DriverLog } from '../driver-log.js';
import { BASE_FETCH_TIMEOUT_MS, type BaseRefresherDeps, continuesOnBase, isUntouched } from './untouched-branch.js';

/** Moves an untouched task branch to the newest base branch on origin and logs to the task's driver.log. */
export class BaseRefresher {
  private readonly log: DriverLog;
  private get remoteBase(): string {
    return `${TASK_REMOTE}/${this.deps.config.workflow.baseBranch}`;
  }

  constructor(private readonly deps: BaseRefresherDeps) {
    this.log = new DriverLog(deps);
  }

  /** The new baseRef when the branch moved, else undefined. Never throws GitError. */
  refresh(task: TaskState): string | undefined {
    try {
      if (!isUntouched(task, this.deps)) {
        return undefined;
      }

      const newest = this.fetchBase(task);
      if (newest === undefined || newest === task.baseRef) {
        return undefined;
      }
      if (!this.containsBase(task, newest)) {
        this.logMissingBase(task, newest);

        return undefined;
      }

      this.deps.git.fastForward(this.worktree(task), newest);
      this.log.write(task.id, `moved ${task.branch} from ${task.baseRef} to ${newest} (${this.remoteBase})`);

      return newest;
    } catch (error) {
      this.logGitFailure(task, `could not move ${task.branch} to ${this.remoteBase}`, error);

      return undefined;
    }
  }

  private containsBase(task: TaskState, newest: string): boolean {
    return this.deps.git.isAncestor(this.worktree(task), { ancestor: task.baseRef, descendant: newest });
  }

  private fetchBase(task: TaskState): string | undefined {
    const branch = this.deps.config.workflow.baseBranch;
    try {
      return this.deps.git.fetchBranch({
        cwd: this.worktree(task),
        remote: TASK_REMOTE,
        branch,
        timeoutMs: BASE_FETCH_TIMEOUT_MS,
      });
    } catch (error) {
      this.logGitFailure(task, `fetch of ${this.remoteBase} failed`, error);

      return undefined;
    }
  }

  /** Rethrows anything that is not a GitError. */
  private logGitFailure(task: TaskState, failure: string, error: unknown): void {
    if (!(error instanceof GitError)) {
      throw error;
    }
    const reason = error.message.replace(/\s+/g, ' ');
    this.log.write(task.id, `${failure}; ${continuesOnBase(task)} ${task.baseRef}: ${reason}`);
  }

  private logMissingBase(task: TaskState, newest: string): void {
    const missing = `${this.remoteBase} (${newest}) does not contain the base ${task.baseRef} of ${task.id}`;
    this.log.write(task.id, `${missing}, which may have unpushed commits; ${continuesOnBase(task)}`);
  }

  private worktree(task: TaskState): string {
    return this.deps.paths.absolute(task.worktree);
  }
}
