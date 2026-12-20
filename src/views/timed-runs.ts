import type { ConfiguredWorkflow } from '../config/schema.js';
import type { TaskView } from '../engine/tasks/view/task-view.js';
import type { RunRecord } from '../tasks/task-state.js';

import { failsOwedVerdict } from '../tasks/owed-verdict.js';
import { runAgentLabel } from '../tasks/run-agent.js';
import { runWallMs } from './task-stats.js';

/** stopped: the run ended without a result, or its driver died and left it open. */
export type StageRunState = 'failed' | 'passed' | 'running' | 'stopped';

/** A run with its times in epoch milliseconds. */
export interface TimedRun {
  readonly run: RunRecord;
  readonly startMs: number;
  readonly endMs: number;
  readonly state: StageRunState;
}

export interface TimedRunsInput {
  readonly view: Pick<TaskView, 'driverAlive' | 'driverStartedAt' | 'task'>;
  /** After configForTask. */
  readonly config: ConfiguredWorkflow;
  readonly now: Date;
}

/** The driver at work started the run and has not ended it. */
export function isLiveRun(
  run: RunRecord,
  { driverAlive, driverStartedAt }: Pick<TaskView, 'driverAlive' | 'driverStartedAt'>
): boolean {
  return (
    run.endedAt === undefined &&
    driverAlive &&
    driverStartedAt !== undefined &&
    Date.parse(run.startedAt) >= Date.parse(driverStartedAt)
  );
}

/**
 * A dead driver leaves no end time. Until another one writes to the task, its last update is the latest the run is known
 * to have worked; after that nothing tells, so the run counts no time.
 */
function runEndMs(run: RunRecord, { view, now }: TimedRunsInput): number {
  const startMs = Date.parse(run.startedAt);
  if (run.endedAt !== undefined) {
    return startMs + (runWallMs(run) ?? 0);
  }
  if (isLiveRun(run, view)) {
    return now.getTime();
  }

  return !view.driverAlive && run === view.task.runs.at(-1)
    ? Math.max(startMs, Date.parse(view.task.updatedAt))
    : startMs;
}

/**
 * A message to a finished session is a run without a verdict, and it leaves the persona's result as it was. In a stage
 * with several personas it has the round of the run it follows. A stage with one persona records a gate reply the same
 * way, so there only a run that exited 0 keeps the result.
 */
function keepsResultOf(run: RunRecord, earlier: RunRecord): boolean {
  return run.round === undefined ? run.exitCode === 0 : run.round === earlier.round;
}

function ownState(run: RunRecord, personas: ConfiguredWorkflow['personas']): StageRunState {
  if (run.exitCode === null) {
    return 'stopped';
  }
  if (run.exitCode !== undefined && run.exitCode !== 0) {
    return 'failed';
  }
  const persona = run.persona === undefined ? undefined : personas.get(run.persona);
  // Whether a persona that left the config owed its verdict is unknown, so a recorded fail counts.
  const failed = persona === undefined ? run.verdict === 'fail' : failsOwedVerdict(persona, run.verdict);

  return failed ? 'failed' : 'passed';
}

function runState(run: RunRecord, earlier: readonly TimedRun[], { view, config }: TimedRunsInput): StageRunState {
  if (run.endedAt === undefined) {
    return isLiveRun(run, view) ? 'running' : 'stopped';
  }
  if (run.verdict !== undefined || run.sessionId === undefined) {
    return ownState(run, config.personas);
  }

  const followed = earlier.findLast(
    ({ run: other }) =>
      other.stage === run.stage && runAgentLabel(other) === runAgentLabel(run) && other.sessionId === run.sessionId
  );

  return followed !== undefined && keepsResultOf(run, followed.run) ? followed.state : ownState(run, config.personas);
}

/** The runs that did something, in the order they were recorded. */
export function timedRuns(input: TimedRunsInput): TimedRun[] {
  const timed: TimedRun[] = [];

  for (const run of input.view.task.runs) {
    const startMs = Date.parse(run.startedAt);
    if (run.kind !== 'skipped' && Number.isFinite(startMs)) {
      timed.push({ run, startMs, endMs: runEndMs(run, input), state: runState(run, timed, input) });
    }
  }

  return timed;
}
