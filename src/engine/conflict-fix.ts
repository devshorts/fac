import type { ConflictFix } from '../tasks/task-state.js';

import { isCommandStage, type Workflow } from '../config/schema.js';
import { stageIndex } from './stage-lookup.js';

/**
 * The fix a conflict at `conflictStage` starts: skips lists the stages after onFail and before conflictStage, cut at
 * the first command stage. Undefined when there are none.
 */
export function startConflictFix(
  workflow: Workflow,
  input: { onFail: string; conflictStage: string }
): ConflictFix | undefined {
  const { onFail, conflictStage } = input;
  const between = workflow.stages.slice(stageIndex(workflow, onFail) + 1, stageIndex(workflow, conflictStage));
  const firstCommand = between.findIndex(isCommandStage);
  const skipped = firstCommand < 0 ? between : between.slice(0, firstCommand);

  return skipped.length === 0 ? undefined : { stage: conflictStage, skips: skipped.map(stage => stage.name) };
}

/** The fix while `nextStage` is one of its skips; undefined once the task enters any other stage. */
export function remainingConflictFix(fix: ConflictFix | undefined, nextStage: string): ConflictFix | undefined {
  return fix?.skips.includes(nextStage) === true ? fix : undefined;
}

/** Why a conflict fix skips `stage`; undefined when the fix does not list it. */
export function conflictSkipReason(fix: ConflictFix | undefined, stage: string): string | undefined {
  const remaining = remainingConflictFix(fix, stage);

  return remaining === undefined ? undefined : `rebase conflict at "${remaining.stage}": only the conflict fix is new`;
}
