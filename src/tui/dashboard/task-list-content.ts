import type { TaskView } from '../../engine/engine-contracts.js';
import type { DashboardRow } from '../../views/task-order.js';

import { type CollapsibleGraph, collapsibleGraph, drawnTaskIds } from '../../graph/collapsible-graph.js';
import { drawnDependencies } from '../../graph/linked-tasks.js';
import { type TaskFold, taskListEntries, type TaskListEntry } from './task-list-window.js';

export type TaskListMode = 'flat' | 'graph';

/** What the task list shows; drawing, selection, scrolling and mouse hits all read the same one. */
export interface TaskListContent {
  /** The tasks shown, in list order; TaskListEntry.index points into it. */
  readonly rows: readonly DashboardRow[];
  readonly entries: readonly TaskListEntry[];
  /** Drawn task id -> ids it waits for, drawn or hidden; undefined in the flat list. */
  readonly dependencies: ReadonlyMap<string, readonly string[]> | undefined;
  /** Undefined in the flat list. */
  readonly graph: CollapsibleGraph | undefined;
}

export function flatListContent(rows: readonly DashboardRow[]): TaskListContent {
  return { rows, entries: taskListEntries(rows), dependencies: undefined, graph: undefined };
}

type RowsById = ReadonlyMap<string, DashboardRow>;

function foldOf(taskId: string, context: { graph: CollapsibleGraph; collapsed: boolean; rowOf: RowsById }): TaskFold {
  const fold = context.graph.folds.get(taskId);
  if (fold === undefined) {
    return { kind: 'none' };
  }
  if (!context.collapsed) {
    return { kind: 'expanded' };
  }

  return {
    kind: 'collapsed',
    hiddenCount: fold.length,
    needsYou: fold.some(id => context.rowOf.get(id)?.view.needsYou === true),
  };
}

/**
 * `rows` must hold the done tasks too; `doneParents` are the ids a parent link may name. The tasks that wait only for
 * a task in `collapsed` are left out.
 */
export function graphListContent(
  rows: readonly DashboardRow[],
  doneParents: ReadonlySet<string>,
  collapsed: ReadonlySet<string>
): TaskListContent {
  const tasks = rows.map(row => row.view.task);
  const graph = collapsibleGraph(tasks, collapsed);
  const drawnIds = drawnTaskIds(graph.rows);
  const rowOf: RowsById = new Map(rows.map(row => [row.view.task.id, row]));
  const drawnRows = drawnIds.flatMap(id => rowOf.get(id) ?? []);
  const indexOf = new Map(drawnIds.map((id, index) => [id, index]));

  const entries = graph.rows.flatMap((line): TaskListEntry[] => {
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
    const fold = foldOf(line.taskId, { graph, collapsed: collapsed.has(line.taskId), rowOf });

    return [{ kind: 'task', row, index, node: { lanes: line.lines, ...parentLink, fold } }];
  });

  return {
    rows: drawnRows,
    entries,
    dependencies: drawnDependencies(tasks, new Set(drawnIds), graph.hiddenUnder),
    graph,
  };
}

/** The task, else the collapsed row that hides it, else the first. */
export function selectedIn(content: TaskListContent, taskId: string | undefined): TaskView | undefined {
  const shownId = taskId === undefined ? undefined : (content.graph?.hiddenUnder.get(taskId) ?? taskId);

  return (content.rows.find(row => row.view.task.id === shownId) ?? content.rows[0])?.view;
}

/** `taskId` while the content draws or hides it, else the first row's id. */
export function keptSelection(content: TaskListContent, taskId: string | undefined): string | undefined {
  const hidden = taskId !== undefined && content.graph?.hiddenUnder.has(taskId) === true;

  return hidden ? taskId : selectedIn(content, taskId)?.task.id;
}
