import type { RunRecord } from './task-state.js';

/** The stage's own runs; a setup run is recorded at the stage it ran before. */
function runsOf(runs: readonly RunRecord[], stage: string): RunRecord[] {
  return runs.filter(run => run.stage === stage && run.kind !== 'setup');
}

/**
 * The persona runs that say where the stage stands: the newest run of each persona in the round of the stage's last run,
 * in the order the personas first started. A last run without a round stands alone. [] when the stage never ran or its
 * last run was not a persona's, e.g. it was skipped.
 */
export function latestRound(runs: readonly RunRecord[], stage: string): RunRecord[] {
  const stageRuns = runsOf(runs, stage);
  const last = stageRuns.at(-1);
  if (last?.kind !== 'persona') {
    return [];
  }
  if (last.round === undefined) {
    return [last];
  }

  const newest = new Map(stageRuns.filter(run => run.round === last.round).map(run => [run.persona, run]));

  return [...newest.values()];
}

/** The number for a new round of the stage: 1 + the highest so far, or 1 when no run has one. */
export function nextRound(runs: readonly RunRecord[], stage: string): number {
  return 1 + Math.max(0, ...runsOf(runs, stage).map(run => run.round ?? 0));
}
