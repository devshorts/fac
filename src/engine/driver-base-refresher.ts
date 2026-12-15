import fs from 'node:fs';

import type { FactoryConfig } from '../config/schema.js';
import type { RuntimeEnv } from '../env/runtime-env.js';
import type { GitService } from '../git/git-service.js';
import type { FactoryPaths } from '../paths/factory-paths.js';
import type { TaskState } from '../tasks/task-state.js';

import { GitError } from '../git/git-error.js';
import { TASK_REMOTE } from '../git/task-remote.js';

const BASE_FETCH_TIMEOUT_MS = 30_000;

export interface BaseRefresherDeps {
  paths: FactoryPaths;
  config: FactoryConfig;
  git: GitService;
  env: RuntimeEnv;
}

/** Moves an untouched task branch to the newest base branch on origin and logs to the task's driver.log. */
export class BaseRefresher {
  private get remoteBase(): string {
    return `${TASK_REMOTE}/${this.deps.config.workflow.baseBranch}`;
  }

  constructor(private readonly deps: BaseRefresherDeps) {}

  /** The new baseRef when the branch moved, else undefined. Never throws GitError. */
  refresh(task: TaskState): string | undefined {
    try {
      if (!this.isUntouched(task)) {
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
      this.log(task, `moved ${task.branch} from ${task.baseRef} to ${newest} (${this.remoteBase})`);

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

  /**
   * The branch check also covers a worktree folder git no longer knows: git resolves it to the main checkout, which is
   * on another branch.
   */
  private isUntouched(task: TaskState): boolean {
    const { git } = this.deps;
    const worktree = this.worktree(task);
    if (task.kind === 'onboard' || !fs.existsSync(worktree)) {
      return false;
    }
    if (git.currentBranch(worktree) !== task.branch) {
      return false;
    }

    return git.revParse(worktree, 'HEAD') === task.baseRef && git.isClean(worktree);
  }

  private log(task: TaskState, line: string): void {
    fs.appendFileSync(this.deps.paths.driverLogFile(task.id), `${this.deps.env.now().toISOString()} ${line}\n`);
  }

  /** Rethrows anything that is not a GitError. */
  private logGitFailure(task: TaskState, failure: string, error: unknown): void {
    if (!(error instanceof GitError)) {
      throw error;
    }
    const reason = error.message.replace(/\s+/g, ' ');
    this.log(task, `${failure}; ${continuesOnBase(task)} ${task.baseRef}: ${reason}`);
  }

  private logMissingBase(task: TaskState, newest: string): void {
    const missing = `${this.remoteBase} (${newest}) does not contain the base ${task.baseRef} of ${task.id}`;
    this.log(task, `${missing}, which may have unpushed commits; ${continuesOnBase(task)}`);
  }

  private worktree(task: TaskState): string {
    return this.deps.paths.absolute(task.worktree);
  }
}

function continuesOnBase(task: Pick<TaskState, 'id'>): string {
  return `${task.id} continues on its current base`;
}
