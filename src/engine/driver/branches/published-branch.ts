import type { TaskState } from '../../../tasks/task-state.js';

import { publishesBranch, type Workflow } from '../../../config/schema.js';

/** Whether a stage with publishesBranch has passed once. A later send-back does not change that. */
export function hasPublishedBranch(workflow: Workflow, task: Pick<TaskState, 'runs'>): boolean {
  const publishing = new Set(workflow.stages.filter(publishesBranch).map(stage => stage.name));

  return task.runs.some(run => run.kind === 'command' && run.exitCode === 0 && publishing.has(run.stage));
}
