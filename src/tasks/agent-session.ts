import type { RunnerKind } from '../config/schema.js';
import type { TaskState } from './task-state.js';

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
}

/** The latest run with a session id, runner and persona; undefined when none has all three. */
export function latestAgentSession(task: Pick<TaskState, 'id' | 'runs'>): AgentSession | undefined {
  const run = task.runs.findLast(
    candidate => candidate.sessionId !== undefined && candidate.runner !== undefined && candidate.persona !== undefined
  );

  if (run?.sessionId === undefined || run.runner === undefined || run.persona === undefined) {
    return undefined;
  }

  return {
    id: run.sessionId,
    name: agentSessionName({ taskId: task.id, stage: run.stage, persona: run.persona }),
    runner: run.runner,
  };
}
