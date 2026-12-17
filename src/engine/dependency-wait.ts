import type { TaskState, TaskStatus } from '../tasks/task-state.js';

import { waitsForDependencies, type Workflow } from '../config/schema.js';
import { findStage, stageIndex } from './stage-lookup.js';

type PlacedTask = Pick<TaskState, 'runs' | 'stage' | 'status'>;

/** Whether the stage named `name` has waitForDependencies; false for a stage the workflow no longer has. */
export function isWaitStage(workflow: Workflow, name: string): boolean {
  const stage = findStage(workflow, name);

  return stage !== undefined && waitsForDependencies(stage);
}

function settledStatus(waits: boolean, openDependencies: readonly string[]): TaskStatus {
  if (!waits) {
    return 'ready';
  }

  // running, not ready: a dependency added from here on finds that the stage began, and is refused.
  return openDependencies.length > 0 ? 'awaiting_tasks' : 'running';
}

/**
 * Whether a ready or waiting task goes on, decided just before its stage starts: awaiting_tasks while the stage waits
 * and a dependency is open, running once none is, ready at a stage that does not wait. A task in any other status, or
 * already in the right one, comes back as the same object.
 */
export function settleDependencyWait(input: {
  task: TaskState;
  workflow: Workflow;
  /** Dependency ids that are not done. */
  openDependencies: readonly string[];
  now: string;
}): TaskState {
  const { task, workflow, openDependencies, now } = input;
  if (task.status !== 'ready' && task.status !== 'awaiting_tasks') {
    return task;
  }

  const status = settledStatus(isWaitStage(workflow, task.stage), openDependencies);

  return status === task.status ? task : { ...task, status, updatedAt: now };
}

/** A skipped run leaves nothing behind, so only other runs count. A send-back can return a task that ran here before. */
function hasBegunStage({ runs, stage, status }: PlacedTask): boolean {
  if (status === 'awaiting_tasks') {
    return false;
  }

  return (
    status === 'running' ||
    status === 'awaiting_gate' ||
    runs.some(run => run.stage === stage && run.kind !== 'skipped')
  );
}

/** Whether the last stage that waits is behind the task or has begun. False when no stage waits. */
export function isPastDependencyWait(workflow: Workflow, task: PlacedTask): boolean {
  const lastWait = workflow.stages.findLastIndex(waitsForDependencies);
  const current = stageIndex(workflow, task.stage);
  if (lastWait < 0 || current < lastWait) {
    return false;
  }

  return current > lastWait || hasBegunStage(task);
}

/** Whether the task still has a stage ahead that waits for its dependencies. */
export function willWaitForDependencies(workflow: Workflow, task: PlacedTask): boolean {
  return workflow.stages.some(waitsForDependencies) && !isPastDependencyWait(workflow, task);
}
