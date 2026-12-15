import type { Workflow } from '../config/schema.js';
import { stageFitsSize } from '../engine/stage-skip.js';
import type { TaskState } from '../tasks/task-state.js';

/**
 * Workflow stage names in order, minus stages whose `sizes` exclude the task's size (the size rule of
 * engine/stage-skip.ts; an unsized task or a stage without `sizes` keeps the stage).
 */
export function taskStageStrip(workflow: Workflow, task: Pick<TaskState, 'size'>): string[] {
  return workflow.stages.filter((stage) => stageFitsSize(stage, task)).map((stage) => stage.name);
}
