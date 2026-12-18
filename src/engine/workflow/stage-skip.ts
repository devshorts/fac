import type { TaskState } from '../../tasks/task-state.js';

import {
  isCleanupStage,
  sizesOf,
  type SkipUnless,
  type SkipWhen,
  type Stage,
  type TaskSize,
} from '../../config/schema.js';
import { latestRound } from '../../tasks/latest-round.js';
import { conflictSkipReason } from '../transitions/repair/conflict-fix.js';

type SkippableTask = Pick<TaskState, 'conflictFix' | 'noChanges' | 'runs' | 'size'>;

/** Why a task of `size` skips the stage; undefined when the stage runs for that size or the task is unsized. */
export function sizeSkipReason(stage: Pick<Stage, 'sizes'>, size: TaskSize | undefined): string | undefined {
  const sizes = sizesOf(stage);
  if (size === undefined || sizes.includes(size)) {
    return undefined;
  }

  return `size ${size} is not in [${sizes.join(', ')}]`;
}

/** False only when the task has a size and the stage's sizes exclude it; an unsized task or unsized stage runs. */
export function stageFitsSize(stage: Pick<Stage, 'sizes'>, task: Pick<TaskState, 'size'>): boolean {
  return sizeSkipReason(stage, task.size?.value) === undefined;
}

/** A missing signal counts as YES, like a missing NEEDS_HUMAN: the stage runs, also when the named stage did not. */
function signalSkipReason(condition: SkipUnless, task: Pick<TaskState, 'runs'>): string | undefined {
  const round = latestRound(task.runs, condition.stage);
  const saidNo = round.length > 0 && round.every(run => run.flags?.[condition.signal] === false);

  return saidNo ? `"${condition.stage}" reported ${condition.signal}: NO` : undefined;
}

function conditionSkipReason(condition: SkipWhen, task: Pick<TaskState, 'size'>): string | undefined {
  return task.size?.source === 'given' ? `skipWhen ${condition}: size ${task.size.value} was set by --size` : undefined;
}

/**
 * Why the stage does not run for this task; undefined when it runs. A task that needs no change runs cleanup only,
 * whatever its size; for any other task the order is size, conflict fix, skipWhen, skipUnless.
 */
export function stageSkipReason(input: { stage: Stage; task: SkippableTask }): string | undefined {
  const { stage, task } = input;
  if (task.noChanges !== undefined) {
    return isCleanupStage(stage) ? undefined : 'no change is needed';
  }

  return (
    sizeSkipReason(stage, task.size?.value) ??
    conflictSkipReason(task.conflictFix, stage.name) ??
    (stage.skipWhen === undefined ? undefined : conditionSkipReason(stage.skipWhen, task)) ??
    (stage.skipUnless === undefined ? undefined : signalSkipReason(stage.skipUnless, task))
  );
}
