import type { Workflow } from '../config/schema.js';

import { siblingBelow } from './task-family.js';
import { isOpen, type TaskState } from './task-state.js';

/** Where a task's branch belongs before its next stage. */
export type StackStep =
  /** The task is not stacked; its branch belongs on the workflow's base branch. */
  | { kind: 'none' }
  /** The task below is cancelled or unknown, so the branch stays where it is. */
  | { kind: 'stay' }
  | { kind: 'follow'; below: Pick<TaskState, 'branch' | 'id'> }
  /** Off the branch below, onto the workflow's base branch. */
  | { kind: 'leave' };

export interface StackStepInput {
  task: TaskState;
  tasks: readonly TaskState[];
  isPublished: (task: TaskState) => boolean;
}

/** The branch the task's work is compared with and merges into. */
export function baseBranchOf(task: Pick<TaskState, 'stack'>, workflow: Pick<Workflow, 'baseBranch'>): string {
  return task.stack === undefined || task.stack.landed ? workflow.baseBranch : task.stack.branch;
}

/** The one unfinished sibling dependency, when it is open and its branch is published, so a task can build on it. */
export function siblingToBuildOn({ task, tasks, isPublished }: StackStepInput): TaskState | undefined {
  const below = siblingBelow(task, tasks);

  return below !== undefined && isOpen(below) && isPublished(below) ? below : undefined;
}

export function stackStep(input: StackStepInput): StackStep {
  const { task, tasks } = input;
  const { stack } = task;
  if (stack === undefined) {
    const below = siblingToBuildOn(input);

    return below !== undefined ? { kind: 'follow', below } : { kind: 'none' };
  }

  const below = tasks.find(other => other.id === stack.taskId);
  if (stack.landed || !task.dependsOn.includes(stack.taskId) || below?.status === 'done') {
    return { kind: 'leave' };
  }

  return below === undefined || !isOpen(below) ? { kind: 'stay' } : { kind: 'follow', below };
}
