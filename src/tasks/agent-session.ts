import type { RunnerKind } from '../config/schema.js';
import type { RunRecord, TaskState } from './task-state.js';

import { latestRuns } from './latest-round.js';

export interface AgentSessionNameInput {
  taskId: string;
  stage: string;
  persona: string;
}

/** Display name of a stage's agent session, e.g. "fac T-011 synthesize (synthesizer)". */
export function agentSessionName(input: AgentSessionNameInput): string {
  return `fac ${input.taskId} ${input.stage} (${input.persona})`;
}

export interface AgentSession {
  /** claude session uuid or agy conversation id. */
  id: string;
  name: string;
  runner: RunnerKind;
  /** Absent when the run used the runner's default. */
  model?: string;
}

function sessionOf(taskId: string, run: RunRecord): AgentSession | undefined {
  if (run.sessionId === undefined || run.runner === undefined || run.persona === undefined) {
    return undefined;
  }

  return {
    id: run.sessionId,
    name: agentSessionName({ taskId, stage: run.stage, persona: run.persona }),
    runner: run.runner,
    ...(run.model === undefined ? {} : { model: run.model }),
  };
}

/** The latest run with a session id, runner and persona; undefined when none has all three. */
export function latestAgentSession(task: Pick<TaskState, 'id' | 'runs'>): AgentSession | undefined {
  const run = task.runs.findLast(candidate => sessionOf(task.id, candidate) !== undefined);

  return run === undefined ? undefined : sessionOf(task.id, run);
}

/** The sessions of the round that the newest run with a session belongs to, in latestRuns order; [] when none. */
export function roundSessions(task: Pick<TaskState, 'id' | 'runs'>): AgentSession[] {
  const newest = task.runs.findLastIndex(run => sessionOf(task.id, run) !== undefined);

  return latestRuns(task.runs.slice(0, newest + 1)).flatMap(run => sessionOf(task.id, run) ?? []);
}
