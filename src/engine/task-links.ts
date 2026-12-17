import type { StageHold } from '../queue/stage-holds.js';
import type { TaskState, TaskStatus } from '../tasks/task-state.js';
import type { TaskView } from './task-view.js';

import { tasksById, waitsFor } from '../queue/task-queue.js';
import { childIdLookup } from '../tasks/task-family.js';
import { isOpen } from '../tasks/task-state.js';

/** The TaskView fields that come from other tasks. */
export type TaskLinks = Pick<TaskView, 'children' | 'stageHold' | 'waitsFor' | 'waitsForCancelled'>;

/** Looks up the links of any task among `tasks`. */
export class TaskLinkIndex {
  private readonly byId: ReadonlyMap<string, TaskState>;
  private readonly childIdsOf: (taskId: string) => string[];

  constructor(
    tasks: readonly TaskState[],
    private readonly holdOf: (task: TaskState) => StageHold | undefined
  ) {
    this.byId = tasksById(tasks);
    this.childIdsOf = childIdLookup(tasks);
  }

  of(task: TaskState): TaskLinks {
    const open = isOpen(task) ? waitsFor(task, this.byId) : [];
    const stageHold = task.status === 'awaiting_tasks' ? this.holdOf(task) : undefined;

    return {
      children: this.childIdsOf(task.id),
      waitsFor: open,
      waitsForCancelled: open.filter(id => this.byId.get(id)?.status === 'cancelled'),
      ...(stageHold === undefined ? {} : { stageHold }),
    };
  }
}

const NEEDS_YOU: ReadonlySet<TaskStatus> = new Set(['awaiting_gate', 'blocked', 'failed']);

/** Whether the task waits on the person: at a gate, stopped, stale, or waiting for a task that will never be done. */
export function taskNeedsYou(input: {
  status: TaskStatus;
  stale: boolean;
  waitsForCancelled: readonly string[];
}): boolean {
  const { status, stale, waitsForCancelled } = input;

  return stale || NEEDS_YOU.has(status) || (status === 'awaiting_tasks' && waitsForCancelled.length > 0);
}
