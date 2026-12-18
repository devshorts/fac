import type { StageResult } from '../../engine-contracts.js';

/** What one persona run can report; a StageResult without the kinds only whole stages have. */
export type PersonaOutcome = Extract<
  StageResult,
  { kind: 'blocked' | 'error' | 'fail' | 'limit' | 'no-changes' | 'pass' | 'stopped' }
>;

export interface PersonaResult {
  result: PersonaOutcome;
  /** `## <file>`, a blank line and the content of each task file the run wrote; undefined when it wrote none. */
  written: string | undefined;
}

function joinReasons(outcomes: readonly { reason: string }[]): string {
  return outcomes.map(outcome => outcome.reason).join('; ');
}

/** A failed or blocked persona gives its reason and its files, a passed one only its files. */
function failureSections({ result, written }: PersonaResult): string[] {
  const files = written === undefined ? [] : [written];
  if (result.kind !== 'fail' && result.kind !== 'blocked') {
    return files;
  }
  const detail = written ?? result.failureContext;

  return detail === result.reason ? [result.reason] : [result.reason, detail];
}

/**
 * Folds the results of one round, in list order, into the stage's result. stopped wins over limit, limit over error,
 * error over blocked, blocked over fail, fail over no-changes, no-changes over pass. The reasons of the winning kind, or
 * the distinct notes of the limits, are joined with "; ", except that the first no-changes stands alone. The context of
 * a block or a fail holds every persona's files, so the stage that reads it sees the whole round. Throws when no persona
 * ran.
 */
export function combinePersonaResults(results: readonly PersonaResult[]): PersonaOutcome {
  if (results.length === 0) {
    throw new Error('no persona ran');
  }
  const outcomes = results.map(({ result }) => result);

  if (outcomes.some(outcome => outcome.kind === 'stopped')) {
    return { kind: 'stopped' };
  }

  const limits = outcomes.filter(outcome => outcome.kind === 'limit');
  if (limits.length > 0) {
    return { kind: 'limit', note: [...new Set(limits.map(limit => limit.note))].join('; ') };
  }

  const errors = outcomes.filter(outcome => outcome.kind === 'error');
  if (errors.length > 0) {
    return { kind: 'error', reason: joinReasons(errors) };
  }

  const failureContext = results.flatMap(failureSections).join('\n\n');

  const blocks = outcomes.filter(outcome => outcome.kind === 'blocked');
  if (blocks.length > 0) {
    return { kind: 'blocked', reason: joinReasons(blocks), failureContext };
  }

  const failures = outcomes.filter(outcome => outcome.kind === 'fail');
  if (failures.length > 0) {
    return { kind: 'fail', reason: joinReasons(failures), failureContext };
  }

  const noChanges = outcomes.find(outcome => outcome.kind === 'no-changes');
  if (noChanges !== undefined) {
    return noChanges;
  }

  const passes = outcomes.filter(outcome => outcome.kind === 'pass');

  return { kind: 'pass', needsHuman: passes.some(pass => pass.needsHuman !== false) };
}
