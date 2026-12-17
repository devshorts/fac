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
 * do not, so maxParallel caps concurrent agents and gates may accumulate while the queue keeps moving.
 */
export function occupiesSlot(entry: SlotTask): boolean {
  return entry.driverAlive;
}

/**
 * Ids to start now in queue order: skips held, waiting, unreadable and live-driver tasks and those whose brief is
 * being updated; at most maxParallel - occupied.
 */
export function tasksToStart(input: { tasks: readonly SlotTask[]; maxParallel: number }): string[] {
  const free = input.maxParallel - input.tasks.filter(occupiesSlot).length;
  if (free <= 0) {
    return [];
  }

  const byId = tasksById(readableTasks(input.tasks));
  const idle = readableTasks(input.tasks.filter(entry => !occupiesSlot(entry) && !entry.briefUpdating));

  return orderQueue(idle)
    .filter(task => task.hold === undefined && waitsFor(task, byId).length === 0)
    .slice(0, free)
    .map(task => task.id);
}

function readableTasks(entries: readonly SlotTask[]): TaskState[] {
  return entries.map(entry => entry.task).filter(task => task !== undefined);
}
