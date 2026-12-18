import type { RunRecord } from '../../../tasks/task-state.js';

export interface RunCostInput {
  /** RunOutcome.sessionCostUsd. */
  sessionCostUsd: number | undefined;
  /** The session this run resumed; undefined for a new session. */
  resumedSessionId: string | undefined;
  /** This run, excluded from the baseline. */
  runId: string;
  /** task.runs at the end of this run. */
  runs: readonly RunRecord[];
}

/**
 * Cost of one run: the session cost minus the costUsd of every other run with the same sessionId, because the CLI
 * reports a cumulative cost per session. undefined when sessionCostUsd is undefined, or when an earlier run of the
 * resumed session has no costUsd (the baseline is unknown). Clamped at 0.
 */
export function runCostUsd(input: RunCostInput): number | undefined {
  const { sessionCostUsd, resumedSessionId } = input;
  if (sessionCostUsd === undefined) {
    return undefined;
  }
  if (resumedSessionId === undefined) {
    return sessionCostUsd;
  }

  const baseline = sessionBaselineUsd(input.runs, resumedSessionId, input.runId);

  return baseline === undefined ? undefined : Math.max(0, sessionCostUsd - baseline);
}

function sessionBaselineUsd(runs: readonly RunRecord[], sessionId: string, excludeRunId: string): number | undefined {
  const earlier = runs.filter(run => run.sessionId === sessionId && run.runId !== excludeRunId);
  if (earlier.some(run => run.costUsd === undefined)) {
    return undefined;
  }

  return earlier.reduce((sum, run) => sum + (run.costUsd ?? 0), 0);
}
