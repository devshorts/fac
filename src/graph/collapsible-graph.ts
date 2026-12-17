import { type DependencyGraphRow, dependencyGraphRows, type DependencyGraphTask } from './dependency-graph.js';

export interface CollapsibleGraph {
  readonly rows: readonly DependencyGraphRow[];
  /** Task id -> ids it hides while collapsed, in draw order, collapsed or not. Tasks that hide nothing are absent. */
  readonly folds: ReadonlyMap<string, readonly string[]>;
  /** Hidden task id -> the collapsed task drawn in its place. */
  readonly hiddenUnder: ReadonlyMap<string, string>;
}

/** The ids of the rows under the row at `index`. */
function subtreeIds(rows: readonly DependencyGraphRow[], index: number): string[] {
  const depth = rows[index]?.depth ?? 0;
  const after = rows.slice(index + 1);
  const end = after.findIndex(row => row.depth <= depth);

  return (end < 0 ? after : after.slice(0, end)).map(row => row.taskId);
}

function foldsOf(rows: readonly DependencyGraphRow[]): ReadonlyMap<string, readonly string[]> {
  return new Map(
    rows.map((row, index) => [row.taskId, subtreeIds(rows, index)] as const).filter(([, fold]) => fold.length > 0)
  );
}

/** `folds` lists a task before the tasks under it, so the outermost collapsed task hides them all. */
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

/** The dependency graph without the tasks drawn under a task in `collapsed`. */
export function collapsibleGraph(
  tasks: readonly DependencyGraphTask[],
  collapsed: ReadonlySet<string>
): CollapsibleGraph {
  const allRows = dependencyGraphRows(tasks);
  const folds = foldsOf(allRows);
  const hiddenUnder = hiddenTasks(folds, collapsed);

  return { rows: allRows.filter(row => !hiddenUnder.has(row.taskId)), folds, hiddenUnder };
}
