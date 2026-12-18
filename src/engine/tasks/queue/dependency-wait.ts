import type { StageHold } from '../../../queue/stage-holds.js';
import type { TaskState } from '../../../tasks/task-state.js';

import { conflictWaitAt, waitsAtStage, waitsForDependencies, type Workflow } from '../../../config/schema.js';
import { isQueued, withoutHeldSince } from '../../../tasks/task-state.js';
import { findStage, stageIndex } from '../../workflow/stage-lookup.js';

type PlacedTask = Pick<TaskState, 'pathHold' | 'runs' | 'stage' | 'status'>;

/** Whether the stage named `name` has waitForDependencies; false for a stage the workflow no longer has. */
function isWaitStage(workflow: Workflow, name: string): boolean {
  const stage = findStage(workflow, name);

  return stage !== undefined && waitsForDependencies(stage);
}

/** Adds why the task goes on although another one still has an open conflict. */
function withOverdueNote(task: TaskState, conflictId: string, maxMinutes: number): TaskState {
  const line = `went ahead after ${maxMinutes} minutes: ${conflictId} has not merged its conflict fix`;

  return { ...task, note: task.note === undefined ? line : `${task.note}\n${line}` };
}

/**
 * Whether a ready or waiting task goes on, decided just before its stage starts: awaiting_tasks while the stage waits
 * for dependencies and one is open, or while a hold keeps the task out; running once it may enter a stage that waits,
 * ready at a stage that does not. A task that needs no change never waits. A task in any other status, or already in the
 * right one, comes back as the same object.
 */
export function settleDependencyWait(input: {
  task: TaskState;
  workflow: Workflow;
  /** Dependency ids that are not done. */
  openDependencies: readonly string[];
  /** What keeps the task out of its stage, if anything. */
  hold: StageHold | undefined;
  /** The task whose conflict this one no longer waits for. */
  overdueConflict: string | undefined;
  now: string;
}): TaskState {
  const { task, now } = input;
  if (task.status !== 'ready' && task.status !== 'awaiting_tasks') {
    return task;
  }

  const settled = settle(input);

  return settled.status === task.status && settled.heldSince === task.heldSince ? task : { ...settled, updatedAt: now };
}

function settle({
  task,
  workflow,
  openDependencies,
  hold,
  overdueConflict,
  now,
}: Parameters<typeof settleDependencyWait>[0]): TaskState {
  const stage = findStage(workflow, task.stage);
  const conflictWait = conflictWaitAt(workflow, task.stage);

  if (task.noChanges !== undefined) {
    return { ...withoutHeldSince(task), status: 'ready' };
  }
  if (isWaitStage(workflow, task.stage) && openDependencies.length > 0) {
    return { ...withoutHeldSince(task), status: 'awaiting_tasks' };
  }
  if (hold !== undefined) {
    return { ...task, status: 'awaiting_tasks', heldSince: task.heldSince ?? now };
  }
  if (stage === undefined || !waitsAtStage(stage)) {
    return { ...withoutHeldSince(task), status: 'ready' };
  }

  // running, not ready: a dependency added from here on finds that the stage began, and is refused.
  const entered: TaskState = { ...withoutHeldSince(task), status: 'running' };

  return conflictWait === undefined || overdueConflict === undefined
    ? entered
    : withOverdueNote(entered, overdueConflict, conflictWait.maxMinutes);
}

/**
 * A skipped run leaves nothing behind, so only other runs count. A send-back can return a task that ran here before. A
 * path hold comes before the stage, and the task passes the wait again once it is approved.
 */
function hasBegunStage({ pathHold, runs, stage, status }: PlacedTask): boolean {
  if (status === 'awaiting_tasks' || pathHold !== undefined) {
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

/** The first stage with waitForDependencies that the task has not begun; undefined when none is left. */
export function nextDependencyWait(workflow: Workflow, task: PlacedTask): string | undefined {
  const current = stageIndex(workflow, task.stage);
  const firstAhead = hasBegunStage(task) ? current + 1 : current;

  return workflow.stages.find((stage, index) => index >= firstAhead && waitsForDependencies(stage))?.name;
}

/** Whether the task still has a stage ahead that waits for its dependencies. */
export function willWaitForDependencies(workflow: Workflow, task: PlacedTask): boolean {
  return nextDependencyWait(workflow, task) !== undefined;
}

export function addDependencyCommandLine(taskId: string, dependencyId: string): string {
  return `fac queue after ${taskId} ${dependencyId}`;
}

export function removeDependencyCommandLine(taskId: string, dependencyId: string): string {
  return `${addDependencyCommandLine(taskId, dependencyId)} --remove`;
}

/** Why a resume or a force run may not start the task now; undefined when it may. */
export function openDependencyProblem(input: {
  task: Pick<TaskState, 'id' | 'runs' | 'stage' | 'status'>;
  /** Dependency ids that are not done. */
  openDependencies: readonly string[];
  ignoreDependencies: boolean;
}): string | undefined {
  const { task, openDependencies, ignoreDependencies } = input;
  if (openDependencies.length === 0) {
    return undefined;
  }

  const ids = openDependencies.join(', ');
  if (task.status === 'awaiting_tasks') {
    return (
      `${task.id} waits at "${task.stage}" for ${ids}; it goes on by itself when they are done. ` +
      `\`${removeDependencyCommandLine(task.id, '<dep>')}\` drops a dependency.`
    );
  }
  if (isQueued(task) && !ignoreDependencies) {
    return `${task.id} waits for ${ids}; run \`fac force-run ${task.id} --ignore-dependencies\` to start it anyway.`;
  }

  return undefined;
}
