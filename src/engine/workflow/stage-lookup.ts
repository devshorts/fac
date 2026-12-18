import type { Stage, Workflow } from '../../config/schema.js';

import { hasFacGateNote, type TaskState } from '../../tasks/task-state.js';
import { FactoryError } from '../errors.js';

export function findStage(workflow: Workflow, name: string): Stage | undefined {
  return workflow.stages.find(stage => stage.name === name);
}

/** The position of `name` in workflow order, or -1 when it is not in the workflow. */
export function stageIndex(workflow: Workflow, name: string): number {
  return workflow.stages.findIndex(stage => stage.name === name);
}

export function missingStageMessage(name: string): string {
  return `Stage "${name}" is not in the workflow; check .factory/factory.yaml`;
}

export function requireStage(workflow: Workflow, name: string): Stage {
  const stage = findStage(workflow, name);
  if (stage === undefined) {
    throw new FactoryError(missingStageMessage(name));
  }

  return stage;
}

/** The stage after `name`, or undefined when `name` is the last stage. */
export function nextStage(workflow: Workflow, name: string): Stage | undefined {
  const index = stageIndex(workflow, name);
  if (index < 0) {
    throw new FactoryError(missingStageMessage(name));
  }

  return workflow.stages[index + 1];
}

/** Signal names, deduplicated, that later stages' skipUnless read from `stageName`'s runs. */
export function flagsReadFrom(workflow: Workflow, stageName: string): string[] {
  const names = workflow.stages.flatMap(stage =>
    stage.skipUnless?.stage === stageName ? [stage.skipUnless.signal] : []
  );

  return [...new Set(names)];
}

/** task.note when the task is awaiting_gate at a stage that declares gateNote, or when hasFacGateNote; else undefined. */
export function declaredGateNote(workflow: Workflow, task: TaskState): string | undefined {
  if (task.status !== 'awaiting_gate') {
    return undefined;
  }
  const declares = findStage(workflow, task.stage)?.gateNote !== undefined;

  return declares || hasFacGateNote(task) ? task.note : undefined;
}
