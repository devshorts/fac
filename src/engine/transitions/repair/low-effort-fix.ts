import type { TaskState } from '../../../tasks/task-state.js';

import { type FixCause, fixModelOf, type Workflow } from '../../../config/schema.js';
import { requireStage } from '../../workflow/stage-lookup.js';

type LowEffortFix = NonNullable<TaskState['lowEffortFixes']>[string];

function withFix(task: TaskState, stage: string, fix: LowEffortFix): TaskState {
  return { ...task, lowEffortFixes: { ...task.lowEffortFixes, [stage]: fix } };
}

/**
 * Sends the task back to `target` on low effort when its fixWith allows the cause. Rebase conflicts always use
 * low effort (they come from other merges, not from this task's work); failures get at most one low-effort fix
 * per stage per task.
 */
export function startLowEffortFix(
  task: TaskState,
  workflow: Workflow,
  fix: { target: string; cause: FixCause }
): TaskState {
  const { target, cause } = fix;
  if (cause === 'conflict') {
    if (fixModelOf(requireStage(workflow, target), 'conflict') === 'low-effort') {
      return withFix(task, target, 'active');
    }

    return task.lowEffortFixes?.[target] === 'active' ? withFix(task, target, 'spent') : task;
  }

  if (task.lowEffortFixes?.[target] !== undefined) {
    return withFix(task, target, 'spent');
  }

  return fixModelOf(requireStage(workflow, target), cause) === 'low-effort' ? withFix(task, target, 'active') : task;
}

/** Ends the low-effort fix of the task's current stage, if one is active. */
export function settleLowEffortFix(task: TaskState): TaskState {
  return fixesOnLowEffort(task, task.stage) ? withFix(task, task.stage, 'spent') : task;
}

/** Whether a run of `stage` uses its persona's lowEffort settings now. */
export function fixesOnLowEffort(task: Pick<TaskState, 'lowEffortFixes'>, stage: string): boolean {
  return task.lowEffortFixes?.[stage] === 'active';
}
