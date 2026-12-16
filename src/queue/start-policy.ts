import type { TaskState } from '../tasks/task-state.js';

import { orderQueue, tasksById, waitsFor } from './task-queue.js';

export interface SlotTask {
  readonly task: TaskState;
  readonly driverAlive: boolean;
}

/**
 * Only a task with an agent at work holds a slot. Gate-waiting, paused, blocked, failed, done and stale tasks
 * do not, so maxParallel caps concurrent agents and gates may accumulate while the queue keeps moving.
 */
export function occupiesSlot(entry: SlotTask): boolean {
  return entry.driverAlive;
}

/** Ids to start now in queue order: skips held, waiting and live-driver tasks; at most maxParallel - occupied. */
export function tasksToStart(input: { tasks: readonly SlotTask[]; maxParallel: number }): string[] {
  const free = input.maxParallel - input.tasks.filter(occupiesSlot).length;
  if (free <= 0) {
    return [];
  }

  const byId = tasksById(input.tasks.map(entry => entry.task));
  const alive = new Set(input.tasks.filter(occupiesSlot).map(entry => entry.task.id));

  return orderQueue([...byId.values()])
    .filter(task => task.hold === undefined && !alive.has(task.id) && waitsFor(task, byId).length === 0)
    .slice(0, free)
    .map(task => task.id);
}
