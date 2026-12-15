import type { Workflow } from '../config/schema.js';
import type { TaskState } from '../tasks/task-state.js';
import { findStage } from './stage-lookup.js';
import { sizeSkipReason } from './stage-skip.js';

type ResumingTask = Pick<TaskState, 'stage' | 'size'>;

function stageIndex(workflow: Workflow, name: string): number {
  return workflow.stages.findIndex((stage) => stage.name === name);
}

/** The problem when the task's current stage is not in the workflow, e.g. after factory.yaml dropped it. */
export function missingCurrentStageProblem(stage: string): string {
  return `Stage "${stage}" is not in the workflow; check .factory/factory.yaml.`;
}

/** Stages at or before task.stage, in workflow order, that the task's size does not skip. */
export function resumableStages(workflow: Workflow, task: ResumingTask): string[] {
  const current = stageIndex(workflow, task.stage);
  return workflow.stages
    .slice(0, current + 1)
    .filter((stage) => sizeSkipReason(stage, task.size?.value) === undefined)
    .map((stage) => stage.name);
}

/** Stage names from `from` through `to`, inclusive, in workflow order; [] when either is not in the workflow or from comes after to. */
export function stagesBetween(workflow: Workflow, range: { from: string; to: string }): string[] {
  const fromIndex = stageIndex(workflow, range.from);
  const toIndex = stageIndex(workflow, range.to);
  if (fromIndex < 0 || toIndex < 0 || fromIndex > toIndex) return [];
  return workflow.stages.slice(fromIndex, toIndex + 1).map((stage) => stage.name);
}

/** The error message when `from` is not a stage the task may resume from; undefined when it may. */
export function resumeFromProblem(input: {
  workflow: Workflow;
  task: Pick<TaskState, 'id' | 'stage' | 'size'>;
  from: string;
}): string | undefined {
  const { workflow, task, from } = input;
  const target = findStage(workflow, from);
  if (target === undefined) {
    return `Stage "${from}" is not in the workflow; ${task.id} can resume from: ${resumableStages(workflow, task).join(', ')}.`;
  }

  const currentIndex = stageIndex(workflow, task.stage);
  if (currentIndex < 0) return missingCurrentStageProblem(task.stage);
  if (stageIndex(workflow, from) > currentIndex) return `Stage "${from}" comes after the current stage "${task.stage}"; --from only goes back.`;

  const sizeReason = sizeSkipReason(target, task.size?.value);
  return sizeReason === undefined ? undefined : `Stage "${from}" does not run for ${task.id}: ${sizeReason}.`;
}
