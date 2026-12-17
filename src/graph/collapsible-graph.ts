import type { DependencyGraphRow } from './lane-drawing.js';

import { dependencyGraphRows, type DependencyGraphTask } from './dependency-graph.js';

export interface CollapsibleGraph {
  readonly rows: readonly DependencyGraphRow[];
  /** Task id -> ids it hides while collapsed, in draw order, collapsed or not. Tasks that hide nothing are absent. */
  readonly folds: ReadonlyMap<string, readonly string[]>;
  /** Hidden task id -> the collapsed task drawn in its place. */
  readonly hiddenUnder: ReadonlyMap<string, string>;
}

/** Drawn task id -> ids of the drawn tasks it waits for, in draw order. */
type DrawnEdges = ReadonlyMap<string, readonly string[]>;

export function drawnTaskIds(rows: readonly DependencyGraphRow[]): string[] {
  return rows.flatMap(row => (row.kind === 'task' ? [row.taskId] : []));
}

function drawnEdges(tasks: readonly DependencyGraphTask[], drawnIds: readonly string[]): DrawnEdges {
  const dependsOn = new Map(tasks.map(task => [task.id, task.dependsOn]));
  const drawn = new Set(drawnIds);

  return new Map(drawnIds.map(id => [id, (dependsOn.get(id) ?? []).filter(dependency => drawn.has(dependency))]));
}

/**
 * The tasks that wait only for `root`, directly or through each other. Grows from nothing, so the tasks of a cycle
 * that does not go through `root` stay out.
 */
function foldOf(root: string, edges: DrawnEdges): string[] {
  const fold = new Set<string>();
  let sizeBefore: number;

  do {
    sizeBefore = fold.size;

    for (const [id, waitsFor] of edges) {
      if (id !== root && waitsFor.length > 0 && waitsFor.every(other => other === root || fold.has(other))) {
        fold.add(id);
      }
    }
  } while (fold.size > sizeBefore);

  return [...edges.keys()].filter(id => fold.has(id));
}

function foldsOf(edges: DrawnEdges): ReadonlyMap<string, readonly string[]> {
  return new Map([...edges.keys()].map(id => [id, foldOf(id, edges)] as const).filter(([, fold]) => fold.length > 0));
}

/** A later root that hides an earlier one takes over the tasks under it. */
function hiddenTasks(
  folds: ReadonlyMap<string, readonly string[]>,
  collapsed: ReadonlySet<string>
): ReadonlyMap<string, string> {
  const hiddenUnder = new Map<string, string>();

  for (const [root, fold] of folds) {
    if (collapsed.has(root) && !hiddenUnder.has(root)) {
      fold.forEach(id => hiddenUnder.set(id, root));
    }
  }

  return hiddenUnder;
}

/** The visible tasks, with each line from a hidden task moved to the collapsed task that hides it. */
function visibleTasks(
  drawn: readonly DependencyGraphTask[],
  hiddenUnder: ReadonlyMap<string, string>
): DependencyGraphTask[] {
  const collapsedRoots = new Set(hiddenUnder.values());

  return drawn
    .filter(task => !hiddenUnder.has(task.id))
    .map(task => ({
      id: task.id,
      // A done task is drawn only while an open task waits for it, and those may all be hidden.
      status: collapsedRoots.has(task.id) ? 'ready' : task.status,
      dependsOn: [...new Set(task.dependsOn.map(id => hiddenUnder.get(id) ?? id))].filter(id => id !== task.id),
    }));
}

/** The dependency graph without the tasks that wait only for a task in `collapsed`. */
export function collapsibleGraph(
  tasks: readonly DependencyGraphTask[],
  collapsed: ReadonlySet<string>
): CollapsibleGraph {
  const allRows = dependencyGraphRows(tasks);
  const drawnIds = drawnTaskIds(allRows);
  const folds = foldsOf(drawnEdges(tasks, drawnIds));
  const hiddenUnder = hiddenTasks(folds, collapsed);

  if (hiddenUnder.size === 0) {
    return { rows: allRows, folds, hiddenUnder };
  }
  const drawn = new Set(drawnIds);

  const visible = visibleTasks(
    tasks.filter(task => drawn.has(task.id)),
    hiddenUnder
  );

  return { rows: dependencyGraphRows(visible), folds, hiddenUnder };
}
