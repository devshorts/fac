import type { DiffBases } from '../../../git/git-service.js';
import type { TaskState } from '../../../tasks/task-state.js';

import { TASK_REMOTE } from '../../../git/task-remote.js';
import { baseBranchOf } from '../../../tasks/task-stack.js';

/** Onboard tasks start from whatever was checked out, so only their recorded cut sha is a meaningful base. */
export function comparedBranch(task: Pick<TaskState, 'kind' | 'stack'>, baseBranch: string): string | undefined {
  return task.kind === 'onboard' ? undefined : baseBranchOf(task, { baseBranch });
}

/**
 * A change task's branch can be ahead of the local base branch, because the driver moves it to origin's. The local
 * branch below a stacked task may be gone, so only baseRef counts there.
 */
export function taskDiffBases(task: Pick<TaskState, 'baseRef' | 'kind' | 'stack'>, baseBranch: string): DiffBases {
  const branch = comparedBranch(task, baseBranch);
  const isStacked = task.stack !== undefined && !task.stack.landed;

  return branch === undefined || isStacked ? [task.baseRef] : [branch, task.baseRef];
}

/**
 * taskDiffBases plus the remote base branch, because the pr stage rebases onto that without moving baseRef. A stacked
 * task keeps baseRef alone. The remote branch may not exist.
 */
export function taskScopeDiffBases(task: Pick<TaskState, 'baseRef' | 'kind' | 'stack'>, baseBranch: string): DiffBases {
  const bases = taskDiffBases(task, baseBranch);
  const comparesBranch = bases.length > 1;

  return comparesBranch ? [...bases, `${TASK_REMOTE}/${baseBranch}`] : bases;
}
