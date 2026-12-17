import type { DependencyGraphTask } from './dependency-graph.js';

/** Drawn task id -> ids of the drawn tasks it waits for. */
export function drawnDependencies(
  tasks: readonly DependencyGraphTask[],
  drawnIds: ReadonlySet<string>
): ReadonlyMap<string, readonly string[]> {
  return new Map(
    tasks.filter(task => drawnIds.has(task.id)).map(task => [task.id, task.dependsOn.filter(id => drawnIds.has(id))])
  );
}

/** The tasks one line away from `taskId`: those it waits for and those that wait for it. */
export function linkedTasks(dependencies: ReadonlyMap<string, readonly string[]>, taskId: string): ReadonlySet<string> {
  const dependents = [...dependencies].filter(([, waitsFor]) => waitsFor.includes(taskId)).map(([id]) => id);

  return new Set([...(dependencies.get(taskId) ?? []), ...dependents]);
}
