import type { ConflictFix } from '../../../tasks/task-state.js';

import { isCommandStage, isHookStage, type Workflow } from '../../../config/schema.js';
import { stageIndex } from '../../workflow/stage-lookup.js';

/**
 * The fix a conflict at `conflictStage` starts: skips lists every persona stage without a human gate after onFail and
 * before conflictStage,
 * so the fixed branch goes straight back through the command and hook stages, such as the push, to the stage that
 * conflicted.
 * Undefined when there are none.
 */
export function startConflictFix(
  workflow: Workflow,
  input: { onFail: string; conflictStage: string }
): ConflictFix | undefined {
  const { onFail, conflictStage } = input;
  const between = workflow.stages.slice(stageIndex(workflow, onFail) + 1, stageIndex(workflow, conflictStage));

  // A stage a person approves at still runs: skipping it would skip the person.
  const skipped = between.filter(
    stage => !isCommandStage(stage) && !isHookStage(stage) && stage.gate !== 'human' && stage.runsAfterConflict !== true
  );

  return skipped.length === 0 ? undefined : { stage: conflictStage, skips: skipped.map(stage => stage.name) };
}

/** The fix while `nextStage` comes before the stage that conflicted; undefined once the task reaches that stage. */
export function remainingConflictFix(
  fix: ConflictFix | undefined,
  nextStage: string,
  workflow: Workflow
): ConflictFix | undefined {
  if (fix === undefined) {
    return undefined;
  }

  return stageIndex(workflow, nextStage) < stageIndex(workflow, fix.stage) ? fix : undefined;
}

/** Why a conflict fix skips `stage`; undefined when the fix does not list it. */
export function conflictSkipReason(fix: ConflictFix | undefined, stage: string): string | undefined {
  return fix?.skips.includes(stage) === true
    ? `rebase conflict at "${fix.stage}": only the conflict fix is new`
    : undefined;
}
