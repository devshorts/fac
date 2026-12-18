import type { TaskState } from './task-state.js';

const MS_PER_DAY = 86_400_000;

/**
 * Whether the task is done and last changed more than `days` 24-hour days before `now`. False for a time it cannot
 * read.
 */
export function isDoneLongerThan(
  task: Pick<TaskState, 'status' | 'updatedAt'>,
  limit: { days: number; now: Date }
): boolean {
  return task.status === 'done' && limit.now.getTime() - Date.parse(task.updatedAt) > limit.days * MS_PER_DAY;
}
