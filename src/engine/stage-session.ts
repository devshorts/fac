import type { RunRecord, TaskState } from '../tasks/task-state.js';

export interface StageSession {
  persona: string;
  sessionId: string;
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

  return { persona: run.persona, sessionId: run.sessionId };
}

export function hasCurrentStageSession(task: Pick<TaskState, 'runs' | 'stage'>): boolean {
  return lastStageSession(task.runs, task.stage) !== undefined;
}
