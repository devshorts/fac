import { generateKeyBetween } from 'fractional-indexing';

import { FactoryError } from '../engine/errors.js';
import { isQueued, type TaskState } from '../tasks/task-state.js';

export type QueueMove =
  | { kind: 'up' }
  | { kind: 'down' }
  | { kind: 'top' }
  | { kind: 'bottom' }
  | { kind: 'before'; targetId: string }
  | { kind: 'after'; targetId: string };

export interface RankChange {
  readonly taskId: string;
  readonly queueRank: string;
}

interface RankedEntry {
  readonly taskId: string;
  readonly queueRank: string;
}

/** fractional-indexing keys mix upper and lower case, so ranks compare by code point, never localeCompare. */
function compareCodePoints(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function compareQueued(a: TaskState, b: TaskState): number {
  if (a.queueRank !== undefined && b.queueRank !== undefined) {
    return compareCodePoints(a.queueRank, b.queueRank) || compareCodePoints(a.id, b.id);
  }
  if (a.queueRank !== undefined) return -1;
  if (b.queueRank !== undefined) return 1;
  return compareCodePoints(a.id, b.id);
}

/** Queued tasks only: by queueRank in code-point order, rank ties by id, then unranked tasks by id. */
export function orderQueue(tasks: readonly TaskState[]): TaskState[] {
  return tasks.filter(isQueued).toSorted(compareQueued);
}

/** The first rank after `index` that is above `floor`, or null when none is. */
function nextRankAbove(ordered: readonly TaskState[], index: number, floor: string | null): string | null {
  for (const task of ordered.slice(index + 1)) {
    if (task.queueRank !== undefined && (floor === null || task.queueRank > floor)) return task.queueRank;
  }
  return null;
}

/** Ranks for unranked or tied entries so ranks strictly increase along `ordered`. */
export function repairRanks(ordered: readonly TaskState[]): RankChange[] {
  const changes: RankChange[] = [];
  let previous: string | null = null;
  ordered.forEach((task, index) => {
    if (task.queueRank !== undefined && (previous === null || task.queueRank > previous)) {
      previous = task.queueRank;
      return;
    }
    const queueRank = generateKeyBetween(previous, nextRankAbove(ordered, index, previous));
    changes.push({ taskId: task.id, queueRank });
    previous = queueRank;
  });
  return changes;
}

function rankedEntries(ordered: readonly TaskState[], repairs: readonly RankChange[]): RankedEntry[] {
  const repaired = new Map(repairs.map((change) => [change.taskId, change.queueRank]));
  return ordered.map((task) => ({ taskId: task.id, queueRank: repaired.get(task.id) ?? task.queueRank ?? '' }));
}

function requireTarget(others: readonly RankedEntry[], taskId: string, targetId: string): number {
  if (targetId === taskId) throw new FactoryError(`${taskId} cannot move relative to itself.`);
  const index = others.findIndex((entry) => entry.taskId === targetId);
  if (index === -1) throw new FactoryError(`${targetId} is not queued; place ${taskId} relative to a queued task.`);
  return index;
}

/** Index in `others` (the queue without the moved task) where the moved task lands. */
function insertionIndex(input: { others: readonly RankedEntry[]; from: number; taskId: string; move: QueueMove }): number {
  const { others, from, taskId, move } = input;
  switch (move.kind) {
    case 'up':
      return Math.max(from - 1, 0);
    case 'down':
      return Math.min(from + 1, others.length);
    case 'top':
      return 0;
    case 'bottom':
      return others.length;
    case 'before':
      return requireTarget(others, taskId, move.targetId);
    case 'after':
      return requireTarget(others, taskId, move.targetId) + 1;
  }
}

/**
 * repairRanks plus the moved task's rank; [] when nothing moves (--top on the first task).
 * Throws a one-line FactoryError when taskId or targetId is not queued, or targetId === taskId.
 */
export function planMove(ordered: readonly TaskState[], taskId: string, move: QueueMove): RankChange[] {
  const from = ordered.findIndex((task) => task.id === taskId);
  if (from === -1) throw new FactoryError(`${taskId} has started; only queued tasks can change.`);

  const repairs = repairRanks(ordered);
  const entries = rankedEntries(ordered, repairs);
  const others = entries.filter((entry) => entry.taskId !== taskId);
  const to = insertionIndex({ others, from, taskId, move });
  if (to === from) return repairs;

  const queueRank = generateKeyBetween(others[to - 1]?.queueRank ?? null, others[to]?.queueRank ?? null);
  return [...repairs.filter((change) => change.taskId !== taskId), { taskId, queueRank }];
}

/** Rank for a new task at the bottom, after repairing unranked/tied entries. */
export function bottomRank(ordered: readonly TaskState[]): { repairs: RankChange[]; queueRank: string } {
  const repairs = repairRanks(ordered);
  const last = rankedEntries(ordered, repairs).at(-1)?.queueRank ?? null;
  return { repairs, queueRank: generateKeyBetween(last, null) };
}

/** Dependency ids whose task is not `done`; unknown ids count as not done. */
export function waitsFor(task: TaskState, byId: ReadonlyMap<string, TaskState>): string[] {
  return task.dependsOn.filter((id) => byId.get(id)?.status !== 'done');
}

/** Throws a one-line FactoryError when no task has this id. */
export function requireKnownTask(byId: ReadonlyMap<string, TaskState>, taskId: string): void {
  if (!byId.has(taskId)) throw new FactoryError(`${taskId} does not exist.`);
}

/** The dependency path from `from` to `to`, both included; undefined when `to` is unreachable. */
function dependencyPath(byId: ReadonlyMap<string, TaskState>, from: string, to: string): string[] | undefined {
  const seen = new Set<string>();
  const walk = (id: string): string[] | undefined => {
    if (id === to) return [id];
    if (seen.has(id)) return undefined;
    seen.add(id);
    for (const next of byId.get(id)?.dependsOn ?? []) {
      const rest = walk(next);
      if (rest !== undefined) return [id, ...rest];
    }
    return undefined;
  };
  return walk(from);
}

/** Throws a one-line FactoryError: unknown id, self-dependency, or a cycle ("T-001 -> T-002 -> T-001"). */
export function checkDependency(byId: ReadonlyMap<string, TaskState>, taskId: string, dependencyId: string): void {
  requireKnownTask(byId, dependencyId);
  if (dependencyId === taskId) throw new FactoryError(`${taskId} cannot wait for itself.`);

  const cycle = dependencyPath(byId, dependencyId, taskId);
  if (cycle !== undefined) throw new FactoryError(`${[taskId, ...cycle].join(' -> ')} would form a cycle.`);
}
