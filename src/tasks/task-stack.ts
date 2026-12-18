import type { Workflow } from '../config/schema.js';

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

export interface BelowRule {
  /** Which sibling dependencies count; the task below is the only one counted. */
  among: (sibling: TaskState) => boolean;
  /** What the only counted sibling must satisfy to sit below. */
  accepts: (sibling: TaskState) => boolean;
}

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
  return siblingBelow(task, tasks, {
    among: sibling => sibling.status !== 'done',
    accepts: sibling => isOpen(sibling) && isPublished(sibling),
  });
}

/** The only sibling in task.dependsOn that rule.among keeps, when rule.accepts holds; undefined without a parent. */
export function siblingBelow(task: TaskState, tasks: readonly TaskState[], rule: BelowRule): TaskState | undefined {
  const { parent, dependsOn } = task;
  if (parent === undefined) {
    return undefined;
  }

  const counted = tasks.filter(other => other.parent === parent && dependsOn.includes(other.id) && rule.among(other));
  const below = counted.length === 1 ? counted[0] : undefined;

  return below !== undefined && rule.accepts(below) ? below : undefined;
}

/**
 * The tasks stacked with `task`, bottom to top, itself included; cancelled ones end the walk. Below: stack.taskId, or
 * without a stack the only sibling in dependsOn when that is done. Above: the one task whose stack.taskId is this one
 * and not landed; the walk stops when there are several.
 */
export function stackChain(task: TaskState, tasks: readonly TaskState[]): TaskState[] {
  const candidates = tasks.filter(other => other.id !== task.id && other.status !== 'cancelled');

  const below = walk(task, from => stackedBelow(from, candidates));
  const above = walk(task, from => stackedAbove(from, candidates));

  return [...below.reverse(), task, ...above];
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

/** The tasks `next` leads to from `start`, without it. Ends at a task seen before. */
function walk(start: TaskState, next: (from: TaskState) => TaskState | undefined): TaskState[] {
  const found: TaskState[] = [];

  for (let at = next(start); at !== undefined && !found.includes(at); at = next(at)) {
    found.push(at);
  }

  return found;
}

function stackedBelow(task: TaskState, tasks: readonly TaskState[]): TaskState | undefined {
  const { stack } = task;
  if (stack !== undefined) {
    return tasks.find(other => other.id === stack.taskId);
  }

  return siblingBelow(task, tasks, { among: () => true, accepts: sibling => sibling.status === 'done' });
}

function stackedAbove(task: TaskState, tasks: readonly TaskState[]): TaskState | undefined {
  const above = tasks.filter(({ stack }) => stack?.taskId === task.id && !stack.landed);

  return above.length === 1 ? above[0] : undefined;
}
