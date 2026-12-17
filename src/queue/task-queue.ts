import { generateKeyBetween, generateNKeysBetween } from 'fractional-indexing';

import { FactoryError } from '../engine/errors.js';
import { siblingToBuildOn } from '../tasks/task-stack.js';
import { type Hold, isOpen, isQueued, type TaskState } from '../tasks/task-state.js';

export type QueueMove =
  | { kind: 'after'; targetId: string }
  | { kind: 'before'; targetId: string }
  | { kind: 'bottom' }
  | { kind: 'down' }
  | { kind: 'top' }
  | { kind: 'up' };

export interface RankChange {
  readonly taskId: string;
  readonly queueRank: string;
}

/** A queued task at its 1-based place in the queue, with the dependency ids not done yet and its hold. */
export interface QueueEntry {
  readonly task: TaskState;
  readonly position: number;
  readonly waitsFor: string[];
  readonly hold?: Hold;
}

/** What the dashboard shows for a queued task instead of its status. */
export type QueueStatus = 'held' | 'queued' | 'waiting';

interface RankedEntry {
  readonly taskId: string;
  readonly queueRank: string;
}

export function startedError(taskId: string): FactoryError {
  return new FactoryError(`${taskId} has started; only queued tasks can change.`);
}

/** False once a driver took the task, even before it records a run. */
export function isWaitingInQueue({ task, driverAlive }: { task: TaskState; driverAlive: boolean }): boolean {
  return isQueued(task) && !driverAlive;
}

export function tasksById(tasks: readonly TaskState[]): Map<string, TaskState> {
  return new Map(tasks.map(task => [task.id, task]));
}

/** fractional-indexing keys mix upper and lower case, so ranks compare by code point, never localeCompare. */
function compareCodePoints(a: string, b: string): number {
  if (a === b) {
    return 0;
  }

  return a < b ? -1 : 1;
}

function compareQueued(a: TaskState, b: TaskState): number {
  if (a.queueRank !== undefined && b.queueRank !== undefined) {
    return compareCodePoints(a.queueRank, b.queueRank) || compareCodePoints(a.id, b.id);
  }
  if (a.queueRank !== undefined) {
    return -1;
  }
  if (b.queueRank !== undefined) {
    return 1;
  }

  return compareCodePoints(a.id, b.id);
}

/** Queued tasks only: by queueRank in code-point order, rank ties by id, then unranked tasks by id. */
export function orderQueue(tasks: readonly TaskState[]): TaskState[] {
  return tasks.filter(isQueued).toSorted(compareQueued);
}

/** The first rank after `index` that is above `floor`, or null when none is. */
function nextRankAbove(ordered: readonly TaskState[], index: number, floor: string | null): string | null {
  for (const task of ordered.slice(index + 1)) {
    if (task.queueRank !== undefined && (floor === null || task.queueRank > floor)) {
      return task.queueRank;
    }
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
  const repaired = new Map(repairs.map(change => [change.taskId, change.queueRank]));

  return ordered.map(task => ({ taskId: task.id, queueRank: repaired.get(task.id) ?? task.queueRank ?? '' }));
}

function requireTarget(others: readonly RankedEntry[], taskId: string, targetId: string): number {
  if (targetId === taskId) {
    throw new FactoryError(`${taskId} cannot move relative to itself.`);
  }
  const index = others.findIndex(entry => entry.taskId === targetId);
  if (index === -1) {
    throw new FactoryError(`${targetId} is not queued; place ${taskId} relative to a queued task.`);
  }

  return index;
}

/** Index in `others` (the queue without the moved task) where the moved task lands. */
function insertionIndex(input: {
  others: readonly RankedEntry[];
  from: number;
  taskId: string;
  move: QueueMove;
}): number {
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
  const from = ordered.findIndex(task => task.id === taskId);
  if (from === -1) {
    throw startedError(taskId);
  }

  const repairs = repairRanks(ordered);
  const entries = rankedEntries(ordered, repairs);
  const others = entries.filter(entry => entry.taskId !== taskId);
  const to = insertionIndex({ others, from, taskId, move });
  if (to === from) {
    return repairs;
  }

  const queueRank = generateKeyBetween(others[to - 1]?.queueRank ?? null, others[to]?.queueRank ?? null);

  return [...repairs.filter(change => change.taskId !== taskId), { taskId, queueRank }];
}

/** Rank for a new task at the bottom, after repairing unranked/tied entries. */
export function bottomRank(ordered: readonly TaskState[]): { repairs: RankChange[]; queueRank: string } {
  const repairs = repairRanks(ordered);
  const last = rankedEntries(ordered, repairs).at(-1)?.queueRank ?? null;

  return { repairs, queueRank: generateKeyBetween(last, null) };
}

/** Ranks for `count` new tasks right after the last task ranked `rank` or higher in the queue; undefined = the top. */
export function ranksAt(
  ordered: readonly TaskState[],
  { rank, count }: { rank: string | undefined; count: number }
): { repairs: RankChange[]; queueRanks: string[] } {
  const repairs = repairRanks(ordered);
  const ranks = rankedEntries(ordered, repairs).map(entry => entry.queueRank);
  const above = rank === undefined ? [] : ranks.filter(other => other <= rank);

  return {
    repairs,
    queueRanks: generateNKeysBetween(above.at(-1) ?? null, ranks[above.length] ?? null, count),
  };
}

/** Dependency ids whose task is not `done`; unknown ids count as not done. */
export function waitsFor(task: TaskState, byId: ReadonlyMap<string, TaskState>): string[] {
  return task.dependsOn.filter(id => byId.get(id)?.status !== 'done');
}

/** waitsFor without the one open sibling whose branch is published: the task can start on top of that branch. */
export function startBlockers(
  task: TaskState,
  { byId, isPublished }: { byId: ReadonlyMap<string, TaskState>; isPublished: (task: TaskState) => boolean }
): string[] {
  const below = siblingToBuildOn({ task, tasks: [...byId.values()], isPublished });

  return waitsFor(task, byId).filter(id => id !== below?.id);
}

export interface DependencyLinks {
  /** Dependency ids that are not done, unknown ids included. */
  readonly waitsFor: readonly string[];
  /** Open tasks that wait for this one, in the order of `tasks`; [] once this one is done. */
  readonly neededBy: readonly string[];
}

export function dependencyLinks(task: TaskState, tasks: readonly TaskState[]): DependencyLinks {
  const byId = tasksById(tasks);

  const dependents = tasks.filter(other => isOpen(other) && waitsFor(other, byId).includes(task.id));

  return { waitsFor: waitsFor(task, byId), neededBy: dependents.map(other => other.id) };
}

/** Queued tasks in queue order, numbered 1..n. */
export function queueEntries(tasks: readonly TaskState[]): QueueEntry[] {
  const byId = tasksById(tasks);

  return orderQueue(tasks).map((task, index) => ({
    task,
    position: index + 1,
    waitsFor: waitsFor(task, byId),
    ...(task.hold === undefined ? {} : { hold: task.hold }),
  }));
}

/** A hold wins over waiting dependencies. */
export function queueStatus(entry: { readonly waitsFor: readonly string[]; readonly hold?: Hold }): QueueStatus {
  if (entry.hold !== undefined) {
    return 'held';
  }

  return entry.waitsFor.length > 0 ? 'waiting' : 'queued';
}

/** `tasks` with each change's rank applied. */
export function withRanks(tasks: readonly TaskState[], changes: readonly RankChange[]): TaskState[] {
  const ranks = new Map(changes.map(change => [change.taskId, change.queueRank]));

  return tasks.map(task => {
    const queueRank = ranks.get(task.id);

    return queueRank === undefined ? task : { ...task, queueRank };
  });
}

/** The task with this id; throws a one-line FactoryError when there is none. */
export function requireKnownTask(byId: ReadonlyMap<string, TaskState>, taskId: string): TaskState {
  const task = byId.get(taskId);
  if (task === undefined) {
    throw new FactoryError(`${taskId} does not exist.`);
  }

  return task;
}

/** Throws a one-line FactoryError when the task is done, cancelled or split, so its dependencies no longer matter. */
export function requireOpen(task: TaskState): void {
  if (!isOpen(task)) {
    throw new FactoryError(`${task.id} is ${task.status}; what it waits for can no longer change.`);
  }
}

/** Throws a one-line FactoryError when the id names a cancelled or split task, which can never satisfy a dependency. */
export function requireCanFinish(byId: ReadonlyMap<string, TaskState>, taskId: string): void {
  const status = byId.get(taskId)?.status;
  if (status === 'cancelled') {
    throw new FactoryError(`${taskId} is cancelled; nothing can wait for it.`);
  }
  if (status === 'split') {
    throw new FactoryError(`${taskId} was split; wait for its parts instead.`);
  }
}

/** The path from `from` to `to` through tasks that are not done, both included; undefined when there is none. */
function dependencyPath(byId: ReadonlyMap<string, TaskState>, from: string, to: string): string[] | undefined {
  const seen = new Set<string>();

  const walk = (id: string): string[] | undefined => {
    if (id === to) {
      return [id];
    }
    if (seen.has(id)) {
      return undefined;
    }
    seen.add(id);

    const task = byId.get(id);
    const dependencies = task === undefined || task.status === 'done' ? [] : task.dependsOn;

    for (const next of dependencies) {
      const rest = walk(next);
      if (rest !== undefined) {
        return [id, ...rest];
      }
    }

    return undefined;
  };

  return walk(from);
}

/** Throws a one-line FactoryError: unknown, cancelled or split id, self-dependency, or a cycle ("T-001 -> T-002 -> T-001"). */
export function checkDependency(byId: ReadonlyMap<string, TaskState>, taskId: string, dependencyId: string): void {
  requireKnownTask(byId, dependencyId);
  requireCanFinish(byId, dependencyId);
  if (dependencyId === taskId) {
    throw new FactoryError(`${taskId} cannot wait for itself.`);
  }

  const cycle = dependencyPath(byId, dependencyId, taskId);
  if (cycle !== undefined) {
    throw new FactoryError(`${[taskId, ...cycle].join(' -> ')} would form a cycle.`);
  }
}
