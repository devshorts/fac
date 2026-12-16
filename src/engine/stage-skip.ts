import type { TaskState } from '../tasks/task-state.js';

import { sizesOf, type SkipUnless, type Stage, type TaskSize } from '../config/schema.js';
import { latestRound } from '../tasks/latest-round.js';
import { conflictSkipReason } from './conflict-fix.js';

type SkippableTask = Pick<TaskState, 'conflictFix' | 'runs' | 'size'>;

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

/** A missing signal of any persona counts as YES, like a missing NEEDS_HUMAN: the stage runs. */
function signalSkipReason(condition: SkipUnless, task: Pick<TaskState, 'runs'>): string | undefined {
  const round = latestRound(task.runs, condition.stage);
  if (round.length === 0) {
    return `"${condition.stage}" did not run`;
  }
  if (round.every(run => run.flags?.[condition.signal] === false)) {
    return `"${condition.stage}" reported ${condition.signal}: NO`;
  }

  return undefined;
}

/** Why the stage does not run for this task; undefined when it runs. Order: size, conflict fix, skipUnless. */
export function stageSkipReason(input: { stage: Stage; task: SkippableTask }): string | undefined {
  const { stage, task } = input;

  return (
    sizeSkipReason(stage, task.size?.value) ??
    conflictSkipReason(task.conflictFix, stage.name) ??
    (stage.skipUnless === undefined ? undefined : signalSkipReason(stage.skipUnless, task))
  );
}
