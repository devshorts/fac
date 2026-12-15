import type { Stage, Workflow } from '../config/schema.js';
import type { TaskState } from '../tasks/task-state.js';
import { FactoryError } from './errors.js';

export function findStage(workflow: Workflow, name: string): Stage | undefined {
  return workflow.stages.find((stage) => stage.name === name);
}

export function requireStage(workflow: Workflow, name: string): Stage {
  const stage = findStage(workflow, name);
  if (stage === undefined) {
    throw new FactoryError(`Stage "${name}" is not in the workflow; check .factory/factory.yaml`);
  }
  return stage;
}

/** The stage after `name`, or undefined when `name` is the last stage. */
export function nextStage(workflow: Workflow, name: string): Stage | undefined {
  const index = workflow.stages.findIndex((stage) => stage.name === name);
  if (index < 0) {
    throw new FactoryError(`Stage "${name}" is not in the workflow; check .factory/factory.yaml`);
  }
  return workflow.stages[index + 1];
}

/** Signal names, deduplicated, that later stages' skipUnless read from `stageName`'s runs. */
export function flagsReadFrom(workflow: Workflow, stageName: string): string[] {
  const names = workflow.stages.flatMap((stage) => (stage.skipUnless?.stage === stageName ? [stage.skipUnless.signal] : []));
  return [...new Set(names)];
}

/** task.note when the task is awaiting_gate at a stage that declares gateNote; else undefined. */
export function declaredGateNote(workflow: Workflow, task: TaskState): string | undefined {
  if (task.status !== 'awaiting_gate' || findStage(workflow, task.stage)?.gateNote === undefined) return undefined;
  return task.note;
}
