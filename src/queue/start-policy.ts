import type { TaskState } from '../tasks/task-state.js';
import type { StageHold } from './stage-holds.js';

import { orderQueue, startBlockers, tasksById, waitsFor } from './task-queue.js';

export interface SlotTask {
  /** Undefined when this build cannot read the task's state.yaml; its driver still holds a slot. */
  readonly task: TaskState | undefined;
  readonly driverAlive: boolean;
  /** An agent is updating the brief of this queued task: it holds no slot, and the task waits for it to end. */
  readonly briefUpdating: boolean;
  /** waitsForSlot of the task's unread events; false for an unreadable task. */
  readonly waitsForSlot: boolean;
}

/**
 * Only a task with an agent at work holds a slot. Gate-waiting, brainstorming, paused, blocked, failed, done and stale tasks
 * do not, so gates may accumulate while the queue keeps moving. maxParallel caps tasks, each of which may run several
 * agents at the same time.
 */
export function occupiesSlot(entry: SlotTask): boolean {
  return entry.driverAlive;
}

/**
 * Ids to start now, at most maxParallel - occupied: first the started tasks that may go on, in the order of `tasks`:
 * those that wait for a slot and the awaiting_tasks ones; then queued tasks in queue order; a queued task may also start on the published branch of a sibling (see
 * startBlockers). Skips tasks with open dependencies, unreadable and live-driver tasks, those whose brief is being
 * updated, and held tasks in the queue; a hold in the queue does not stop a task that has started. A task with
 * heldSince starts once no StageHold keeps it out of its stage, and its driver checks the dependencies; one without
 * heldSince starts even with a StageHold, so that its driver records the time.
 */
export function tasksToStart(input: {
  tasks: readonly SlotTask[];
  maxParallel: number;
  holdOf: (task: TaskState) => StageHold | undefined;
  /** Whether the task's branch is on the remote with its pull request open. */
  isPublished: (task: TaskState) => boolean;
}): string[] {
  const free = input.maxParallel - input.tasks.filter(occupiesSlot).length;
  if (free <= 0) {
    return [];
  }

  const byId = tasksById(readableTasks(input.tasks));
  const idle = input.tasks.filter(entry => !occupiesSlot(entry) && !entry.briefUpdating);

  const mayStartWaiting = (task: TaskState): boolean =>
    task.heldSince === undefined ? waitsFor(task, byId).length === 0 : input.holdOf(task) === undefined;

  const started = idle.flatMap(({ task, waitsForSlot }) =>
    task !== undefined && (waitsForSlot || (task.status === 'awaiting_tasks' && mayStartWaiting(task))) ? [task] : []
  );

  const queued = orderQueue(readableTasks(idle)).filter(
    task => task.hold === undefined && startBlockers(task, { byId, isPublished: input.isPublished }).length === 0
  );

  return [...started, ...queued].slice(0, free).map(task => task.id);
}

function readableTasks(entries: readonly SlotTask[]): TaskState[] {
  return entries.map(entry => entry.task).filter(task => task !== undefined);
}
