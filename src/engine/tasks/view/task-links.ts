import type { StageHold } from '../../../queue/stage-holds.js';
import type { TaskState, TaskStatus } from '../../../tasks/task-state.js';
import type { EndedDependencies, TaskView } from './task-view.js';

import { tasksById, waitsFor } from '../../../queue/task-queue.js';
import { childIdLookup } from '../../../tasks/task-family.js';
import { isOpen, NEVER_DONE_STATUSES } from '../../../tasks/task-state.js';

/** The TaskView fields that come from other tasks. */
export type TaskLinks = Pick<TaskView, 'children' | 'ended' | 'stageHold' | 'waitsFor'>;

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
    const openIn = (status: TaskStatus): string[] => open.filter(id => this.byId.get(id)?.status === status);
    const stageHold = task.status === 'awaiting_tasks' ? this.holdOf(task) : undefined;

    return {
      children: this.childIdsOf(task.id),
      waitsFor: open,
      ended: { cancelled: openIn('cancelled'), split: openIn('split') },
      ...(stageHold === undefined ? {} : { stageHold }),
    };
  }
}

const NEEDS_YOU: ReadonlySet<TaskStatus> = new Set(['awaiting_gate', 'brainstorming', 'blocked', 'failed']);

/**
 * Whether the task waits on the person: at a gate, in a brainstorm, stopped, stale, or waiting for a task that will never
 * be done. One that waits for a slot does not: the person has answered or resumed it.
 */
export function taskNeedsYou(input: {
  status: TaskStatus;
  stale: boolean;
  waitsForSlot: boolean;
  ended: EndedDependencies;
}): boolean {
  const { status, stale, waitsForSlot, ended } = input;
  if (waitsForSlot) {
    return false;
  }
  const waitsForever = status === 'awaiting_tasks' && NEVER_DONE_STATUSES.some(ending => ended[ending].length > 0);

  return stale || NEEDS_YOU.has(status) || waitsForever;
}
