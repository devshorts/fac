import type { Workflow } from '../config/schema.js';
import type { TaskState } from '../tasks/task-state.js';

import { stageFitsSize } from '../engine/workflow/stage-skip.js';

/**
 * Workflow stage names in order, minus stages whose `sizes` exclude the task's size (the size rule of
 * engine/workflow/stage-skip.ts; an unsized task or a stage without `sizes` keeps the stage).
 */
export function taskStageStrip(workflow: Workflow, task: Pick<TaskState, 'size'>): string[] {
  return workflow.stages.filter(stage => stageFitsSize(stage, task)).map(stage => stage.name);
}

export type StageState = 'current' | 'done' | 'future';

export interface StageProgress {
  readonly name: string;
  readonly state: StageState;
}

/**
 * Where each stage stands relative to the task's stage: all 'done' when the task is done, none 'current' when it is
 * cancelled or split; the stage that split it is 'done'.
 */
export function stageStates(names: readonly string[], task: Pick<TaskState, 'stage' | 'status'>): StageProgress[] {
  const current = names.indexOf(task.stage);

  return names.map((name, index) => {
    if (task.status === 'done' || index < current || (index === current && task.status === 'split')) {
      return { name, state: 'done' };
    }

    return { name, state: index === current && task.status !== 'cancelled' ? 'current' : 'future' };
  });
}
