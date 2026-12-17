import type { RunRecord } from './task-state.js';

/** The stage's own runs; a setup run is recorded at the stage it ran before. */
export function stageRuns(runs: readonly RunRecord[], stage: string): RunRecord[] {
  return runs.filter(run => run.stage === stage && run.kind !== 'setup');
}

/**
 * The persona runs that say where the stage stands: the newest run of each persona in the round of the stage's last run,
 * in the order the personas first started. A last run without a round stands alone. [] when the stage never ran or its
 * last run was not a persona's, e.g. it was skipped.
 */
export function latestRound(runs: readonly RunRecord[], stage: string): RunRecord[] {
  const ran = stageRuns(runs, stage);
  const last = ran.at(-1);
  if (last?.kind !== 'persona') {
    return [];
  }
  if (last.round === undefined) {
    return [last];
  }

  const newest = new Map(ran.filter(run => run.round === last.round).map(run => [run.persona, run]));

  return [...newest.values()];
}

/** The runs that say where the task stands: the latest round when the last run is a persona's, else the last run alone. */
export function latestRuns(runs: readonly RunRecord[]): RunRecord[] {
  const last = runs.at(-1);
  if (last === undefined) {
    return [];
  }

  return last.kind === 'persona' ? latestRound(runs, last.stage) : [last];
}

/** The number for a new round of the stage: 1 + the highest so far, or 1 when no run has one. */
export function nextRound(runs: readonly RunRecord[], stage: string): number {
  return 1 + Math.max(0, ...stageRuns(runs, stage).map(run => run.round ?? 0));
}
