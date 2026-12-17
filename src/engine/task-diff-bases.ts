import type { DiffBases } from '../git/git-service.js';
import type { TaskKind, TaskState } from '../tasks/task-state.js';

/** Onboard tasks start from whatever was checked out, so only their recorded cut sha is a meaningful base. */
export function comparedBranch(kind: TaskKind, baseBranch: string): string | undefined {
  return kind === 'onboard' ? undefined : baseBranch;
}

/** A change task's branch can be ahead of the local base branch, because the driver moves it to origin's. */
export function taskDiffBases(task: Pick<TaskState, 'baseRef' | 'kind'>, baseBranch: string): DiffBases {
  const branch = comparedBranch(task.kind, baseBranch);

  return branch === undefined ? [task.baseRef] : [branch, task.baseRef];
}
