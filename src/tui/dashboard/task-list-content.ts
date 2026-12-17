import type { TaskView } from '../../engine/engine-contracts.js';
import type { DashboardRow } from '../../views/task-order.js';

import { type CollapsibleGraph, collapsibleGraph } from '../../graph/collapsible-graph.js';
import { drawnDependencies } from '../../graph/linked-tasks.js';
import { type FlatListEntry, type GraphTaskEntry, type TaskFold, taskListEntries } from './task-list-window.js';

export interface FlatListContent {
  readonly mode: 'flat';
  /** The tasks shown, in list order; the index of a task entry points into it. */
  readonly rows: readonly DashboardRow[];
  readonly entries: readonly FlatListEntry[];
}

export interface GraphListContent {
  readonly mode: 'graph';
  /** The tasks drawn, in list order; the index of an entry points into it. */
  readonly rows: readonly DashboardRow[];
  readonly entries: readonly GraphTaskEntry[];
  /** Drawn task id -> ids it waits for, drawn or hidden. */
  readonly dependencies: ReadonlyMap<string, readonly string[]>;
  readonly graph: CollapsibleGraph;
}

/** What the task list shows; drawing, selection, scrolling and mouse hits all read the same one. */
export type TaskListContent = FlatListContent | GraphListContent;

export type TaskListMode = TaskListContent['mode'];

export function flatListContent(rows: readonly DashboardRow[]): FlatListContent {
  return { mode: 'flat', rows, entries: taskListEntries(rows) };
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
 * `rows` must hold the done tasks too; `doneParents` are the ids a parent link may name. The tasks drawn under
 * a task in `collapsed` are left out.
 */
export function graphListContent(
  rows: readonly DashboardRow[],
  doneParents: ReadonlySet<string>,
  collapsed: ReadonlySet<string>
): GraphListContent {
  const tasks = rows.map(row => row.view.task);
  const graph = collapsibleGraph(tasks, collapsed);
  const drawnIds = graph.rows.map(row => row.taskId);
  const rowOf: RowsById = new Map(rows.map(row => [row.view.task.id, row]));
  const drawnRows = drawnIds.flatMap(id => rowOf.get(id) ?? []);
  const indexOf = new Map(drawnIds.map((id, index) => [id, index]));

  const entries = graph.rows.flatMap(({ taskId, prefix, alsoWaitsFor }): GraphTaskEntry[] => {
    const row = rowOf.get(taskId);
    const index = indexOf.get(taskId);
    if (row === undefined || index === undefined) {
      return [];
    }
    const { parent } = row.view.task;
    const parentLink = parent !== undefined && doneParents.has(parent) ? { parent } : {};
    const fold = foldOf(taskId, { graph, collapsed: collapsed.has(taskId), rowOf });

    return [{ kind: 'task', row, index, node: { prefix, alsoWaitsFor, ...parentLink, fold } }];
  });

  return {
    mode: 'graph',
    rows: drawnRows,
    entries,
    dependencies: drawnDependencies(tasks, new Set(drawnIds), graph.hiddenUnder),
    graph,
  };
}

/** Hidden task id -> the collapsed task drawn in its place; empty in the flat list. */
export function hiddenUnderIn(content: TaskListContent): ReadonlyMap<string, string> {
  return content.mode === 'graph' ? content.graph.hiddenUnder : new Map();
}

/** The task, else the collapsed row that hides it, else the first. */
export function selectedIn(content: TaskListContent, taskId: string | undefined): TaskView | undefined {
  const shownId = taskId === undefined ? undefined : (hiddenUnderIn(content).get(taskId) ?? taskId);

  return (content.rows.find(row => row.view.task.id === shownId) ?? content.rows[0])?.view;
}

/** `taskId` while the content draws or hides it, else the first row's id. */
export function keptSelection(content: TaskListContent, taskId: string | undefined): string | undefined {
  const hidden = taskId !== undefined && hiddenUnderIn(content).has(taskId);

  return hidden ? taskId : selectedIn(content, taskId)?.task.id;
}
