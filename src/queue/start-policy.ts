import type { TaskState } from '../tasks/task-state.js';

import { orderQueue, tasksById, waitsFor } from './task-queue.js';

export interface SlotTask {
  /** Undefined when this build cannot read the task's state.yaml; its driver still holds a slot. */
  readonly task: TaskState | undefined;
  readonly driverAlive: boolean;
  /** An agent is updating the brief of this queued task: it holds no slot, and the task waits for it to end. */
  readonly briefUpdating: boolean;
}

/**
 * Only a task with an agent at work holds a slot. Gate-waiting, paused, blocked, failed, done and stale tasks
 * do not, so gates may accumulate while the queue keeps moving. maxParallel caps tasks, each of which may run several
 * agents at the same time.
 */
export function occupiesSlot(entry: SlotTask): boolean {
  return entry.driverAlive;
}

/**
 * Ids to start now, at most maxParallel - occupied: first the awaiting_tasks tasks with no open dependency left, in the
 * order of `tasks`, then queued tasks in queue order. Skips tasks with open dependencies, unreadable and live-driver
 * tasks, those whose brief is being updated, and held tasks in the queue; a hold does not stop a task that has started.
 */
export function tasksToStart(input: { tasks: readonly SlotTask[]; maxParallel: number }): string[] {
  const free = input.maxParallel - input.tasks.filter(occupiesSlot).length;
  if (free <= 0) {
    return [];
  }

  const byId = tasksById(readableTasks(input.tasks));
  const idle = readableTasks(input.tasks.filter(entry => !occupiesSlot(entry) && !entry.briefUpdating));

  const waiting = idle.filter(task => task.status === 'awaiting_tasks');
  const queued = orderQueue(idle).filter(task => task.hold === undefined);

  return [...waiting, ...queued]
    .filter(task => waitsFor(task, byId).length === 0)
    .slice(0, free)
    .map(task => task.id);
}

function readableTasks(entries: readonly SlotTask[]): TaskState[] {
  return entries.map(entry => entry.task).filter(task => task !== undefined);
}
