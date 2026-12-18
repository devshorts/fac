import fs from 'node:fs';

import type { FactoryConfig } from '../../../config/schema.js';
import type { RuntimeEnv } from '../../../env/runtime-env.js';
import type { GitService } from '../../../git/git-service.js';
import type { FactoryPaths } from '../../../paths/factory-paths.js';
import type { TaskState } from '../../../tasks/task-state.js';

export const BASE_FETCH_TIMEOUT_MS = 30_000;

export interface BaseRefresherDeps {
  paths: FactoryPaths;
  config: FactoryConfig;
  git: GitService;
  env: RuntimeEnv;
}

/**
 * Whether the branch of a change task is checked out in its worktree without any work on it. The branch check also
 * covers a worktree folder git no longer knows: git resolves it to the main checkout, which is on another branch.
 */
export function isUntouched(task: TaskState, { git, paths }: Pick<BaseRefresherDeps, 'git' | 'paths'>): boolean {
  const worktree = paths.absolute(task.worktree);
  if (task.kind === 'onboard' || !fs.existsSync(worktree)) {
    return false;
  }
  if (git.currentBranch(worktree) !== task.branch) {
    return false;
  }

  return git.revParse(worktree, 'HEAD') === task.baseRef && git.isClean(worktree);
}

export function continuesOnBase(task: Pick<TaskState, 'id'>): string {
  return `${task.id} continues on its current base`;
}
