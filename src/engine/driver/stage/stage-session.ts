import type { RunRecord, TaskState } from '../../../tasks/task-state.js';

import { latestRound } from '../../../tasks/latest-round.js';

/** Prompt cache TTL for claude runs (FORCE_PROMPT_CACHING_5M=1); older sessions cost more to re-cache than restart. */
export const WARM_SESSION_MAX_AGE_MS = 5 * 60_000;

export interface StageSession {
  persona: string;
  /** Folder of the scope the run reviews; absent for every other run. */
  scope?: string;
  sessionId: string;
  /** The round of the run; absent unless the stage has several personas. */
  round?: number;
  /** ISO timestamp when the session's latest run ended; absent if still running or unknown. */
  endedAt?: string;
}

/** Whether a session's prompt cache is still warm as of `now`. */
export function isSessionWarm(
  endedAt: string | undefined,
  now: Date,
  maxAgeMs: number = WARM_SESSION_MAX_AGE_MS
): boolean {
  if (endedAt === undefined) {
    return false;
  }
  const endedMs = Date.parse(endedAt);

  return Number.isFinite(endedMs) && now.getTime() - endedMs <= maxAgeMs;
}

/** Session of the most recent persona run of this stage that has one. */
export function lastStageSession(runs: readonly RunRecord[], stage: string): StageSession | undefined {
  const run = runs.findLast(
    candidate =>
      candidate.stage === stage &&
      candidate.kind === 'persona' &&
      candidate.sessionId !== undefined &&
      candidate.persona !== undefined
  );

  if (run?.sessionId === undefined || run.persona === undefined) {
    return undefined;
  }

  return {
    persona: run.persona,
    ...(run.scope === undefined ? {} : { scope: run.scope }),
    sessionId: run.sessionId,
    round: run.round,
    ...(run.endedAt === undefined ? {} : { endedAt: run.endedAt }),
  };
}

/**
 * Each persona's session in the stage's latest round, in round order; [] when there is none. A stage with one persona
 * falls back to its most recent run that has a session.
 */
export function stageSessions(runs: readonly RunRecord[], stage: string): StageSession[] {
  const current = latestRound(runs, stage).flatMap(({ persona, scope, sessionId, round, endedAt }) =>
    persona === undefined || sessionId === undefined
      ? []
      : [
          {
            persona,
            ...(scope === undefined ? {} : { scope }),
            sessionId,
            round,
            ...(endedAt === undefined ? {} : { endedAt }),
          },
        ]
  );

  if (current.length > 0) {
    return current;
  }
  const last = lastStageSession(runs, stage);

  return last === undefined || last.round !== undefined ? [] : [last];
}

export function hasCurrentStageSession(task: Pick<TaskState, 'runs' | 'stage'>): boolean {
  return stageSessions(task.runs, task.stage).length > 0;
}

/**
 * Whether an agent of the current stage would hear a message now: through the live driver, or by resuming the stage's
 * session. Nothing hears one once the task is cancelled or split.
 */
export function hearsStageMessages(task: Pick<TaskState, 'runs' | 'stage' | 'status'>, driverAlive: boolean): boolean {
  if (task.status === 'cancelled' || task.status === 'split') {
    return false;
  }

  return driverAlive || hasCurrentStageSession(task);
}
