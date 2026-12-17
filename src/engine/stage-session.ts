import type { RunRecord, TaskState } from '../tasks/task-state.js';

import { latestRound } from '../tasks/latest-round.js';

export interface StageSession {
  persona: string;
  sessionId: string;
  /** The round of the run; absent unless the stage has several personas. */
  round?: number;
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

  return { persona: run.persona, sessionId: run.sessionId, round: run.round };
}

/**
 * Each persona's session in the stage's latest round, in round order; [] when there is none. A stage with one persona
 * falls back to its most recent run that has a session.
 */
export function stageSessions(runs: readonly RunRecord[], stage: string): StageSession[] {
  const current = latestRound(runs, stage).flatMap(({ persona, sessionId, round }) =>
    persona === undefined || sessionId === undefined ? [] : [{ persona, sessionId, round }]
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
