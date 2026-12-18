import { type DependencyGraphTask, graphDependencies } from './dependency-graph.js';

/** Drawn task id -> the real ids it waits for that are drawn or hidden. */
export function drawnDependencies(
  tasks: readonly DependencyGraphTask[],
  drawnIds: ReadonlySet<string>,
  hiddenUnder: ReadonlyMap<string, string>
): ReadonlyMap<string, readonly string[]> {
  return new Map(
    tasks
      .filter(task => drawnIds.has(task.id))
      .map(task => [task.id, graphDependencies(task).filter(id => drawnIds.has(id) || hiddenUnder.has(id))])
  );
}

/**
 * The tasks one line away from `taskId`: those it waits for, or the collapsed task that hides them, and those that
 * wait for it by name. A task that waits only for one hidden under `taskId` is not linked. Never contains `taskId`.
 */
export function linkedTasks(
  dependencies: ReadonlyMap<string, readonly string[]>,
  taskId: string,
  hiddenUnder: ReadonlyMap<string, string>
): ReadonlySet<string> {
  const waitsFor = (dependencies.get(taskId) ?? []).map(id => hiddenUnder.get(id) ?? id);
  const dependents = [...dependencies].filter(([, ids]) => ids.includes(taskId)).map(([id]) => id);

  return new Set([...waitsFor, ...dependents].filter(id => id !== taskId));
}
