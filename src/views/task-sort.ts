import type { TaskView } from '../engine/engine-contracts.js';

import { type TaskStatus, TaskStatusSchema } from '../tasks/task-state.js';

export const TASK_SORT_KEYS = ['id', 'status', 'title'] as const;
export type TaskSortKey = (typeof TASK_SORT_KEYS)[number];
/** 'default' is the built-in order of each list: by id for fac status, grouped needs-you/running/rest in the TUI. */
export type TaskListSort = 'default' | TaskSortKey;
export const TASK_LIST_SORTS: readonly TaskListSort[] = ['default', ...TASK_SORT_KEYS];

type TaskComparator = (a: TaskView, b: TaskView) => number;

const STATUS_RANK: ReadonlyMap<TaskStatus, number> = new Map(
  TaskStatusSchema.options.map((status, rank) => [status, rank])
);

export function isTaskSortKey(text: string): text is TaskSortKey {
  return (TASK_SORT_KEYS as readonly string[]).includes(text);
}

/** Numeric on the task number: T-2 before T-10. */
export function compareTaskIds(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: true });
}

const byId: TaskComparator = (a, b) => compareTaskIds(a.task.id, b.task.id);

const byStatus: TaskComparator = (a, b) =>
  (STATUS_RANK.get(a.task.status) ?? 0) - (STATUS_RANK.get(b.task.status) ?? 0) || byId(a, b);

const byTitle: TaskComparator = (a, b) =>
  a.task.title.toLowerCase().localeCompare(b.task.title.toLowerCase(), 'en') || byId(a, b);

const COMPARATORS: Readonly<Record<TaskSortKey, TaskComparator>> = { id: byId, status: byStatus, title: byTitle };

export function taskComparator(key: TaskSortKey): TaskComparator {
  return COMPARATORS[key];
}

/** The next sort in TASK_LIST_SORTS, wrapping to 'default'. */
export function nextTaskListSort(current: TaskListSort): TaskListSort {
  return TASK_LIST_SORTS[(TASK_LIST_SORTS.indexOf(current) + 1) % TASK_LIST_SORTS.length] ?? 'default';
}
