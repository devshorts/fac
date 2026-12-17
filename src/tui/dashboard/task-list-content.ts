import type { DashboardRow } from '../../views/task-order.js';

import { dependencyGraphRows } from '../../graph/dependency-graph.js';
import { drawnDependencies } from '../../graph/linked-tasks.js';
import { taskListEntries, type TaskListEntry } from './task-list-window.js';

export type TaskListMode = 'flat' | 'graph';

/** What the task list shows; drawing, selection, scrolling and mouse hits all read the same one. */
export interface TaskListContent {
  /** The tasks shown, in list order; TaskListEntry.index points into it. */
  readonly rows: readonly DashboardRow[];
  readonly entries: readonly TaskListEntry[];
  /** Drawn task id -> ids it waits for; undefined in the flat list. */
  readonly dependencies: ReadonlyMap<string, readonly string[]> | undefined;
}

export function flatListContent(rows: readonly DashboardRow[]): TaskListContent {
  return { rows, entries: taskListEntries(rows), dependencies: undefined };
}

/** `rows` must hold the done tasks too; `doneParents` are the ids a parent link may name. */
export function graphListContent(rows: readonly DashboardRow[], doneParents: ReadonlySet<string>): TaskListContent {
  const tasks = rows.map(row => row.view.task);
  const lines = dependencyGraphRows(tasks);
  const drawnIds = lines.flatMap(line => (line.kind === 'task' ? [line.taskId] : []));
  const rowOf = new Map(rows.map(row => [row.view.task.id, row]));
  const drawnRows = drawnIds.flatMap(id => rowOf.get(id) ?? []);
  const indexOf = new Map(drawnIds.map((id, index) => [id, index]));

  const entries = lines.flatMap((line): TaskListEntry[] => {
    if (line.kind === 'link') {
      return [{ kind: 'link', lanes: line.lines }];
    }
    const row = rowOf.get(line.taskId);
    const index = indexOf.get(line.taskId);
    if (row === undefined || index === undefined) {
      return [];
    }
    const { parent } = row.view.task;
    const parentLink = parent !== undefined && doneParents.has(parent) ? { parent } : {};

    return [{ kind: 'task', row, index, node: { lanes: line.lines, ...parentLink } }];
  });

  return { rows: drawnRows, entries, dependencies: drawnDependencies(tasks, new Set(drawnIds)) };
}
