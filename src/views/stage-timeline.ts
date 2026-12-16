import type { TaskView } from '../engine/task-view.js';
import type { InboxEvent, RunKind, RunRecord } from '../tasks/task-state.js';

import { type FactoryConfig, personaEntries, type Stage } from '../config/schema.js';
import { stageFitsSize } from '../engine/stage-skip.js';
import { latestRound } from '../tasks/latest-round.js';
import { failsOwedVerdict } from '../tasks/owed-verdict.js';
import { TERMINAL_STATUSES } from '../tasks/task-state.js';
import { type StageState, stageStates, taskStageStrip } from './task-stages.js';
import { runWallMs } from './task-stats.js';

/** stopped: the run ended without a result, or its driver died and left it open. */
export type StageRunState = 'failed' | 'passed' | 'running' | 'stopped';

export interface StageRunTiming {
  readonly runId: string;
  /** 'setup' is kept, 'skipped' is dropped. */
  readonly kind: RunKind;
  readonly persona: string | undefined;
  /** ISO. */
  readonly startedAt: string;
  /** Of this run alone; not cut at the timeline's end. */
  readonly durationMs: number;
  /** Clock time no earlier run of the stage covers; sums to the stage's wallMs. */
  readonly addedMs: number;
  readonly state: StageRunState;
  /** The run belongs to a visit that a send-back started. */
  readonly afterSendBack: boolean;
}

export interface StageAgentTiming {
  readonly persona: string;
  /** Over every round of the stage; undefined: never ran. */
  readonly wallMs: number | undefined;
  /** waiting: has no run in the latest round. */
  readonly state: StageRunState | 'waiting';
}

export interface StageTiming {
  readonly stage: string;
  readonly state: StageState;
  /** Clock time at least one run covers, setup included; undefined: never ran. */
  readonly wallMs: number | undefined;
  /** Without setup and skipped runs. */
  readonly runCount: number;
  /** Times this stage sent the task back to an earlier one. */
  readonly sendBacks: number;
  readonly runs: readonly StageRunTiming[];
  /** The personas of the current stage in list order, when it has at least two; else []. */
  readonly agents: readonly StageAgentTiming[];
}

/** Where a task's time went. Holds no drawing concerns, so any client can read it. */
export interface StageTimeline {
  /** Workflow order, without the stages the task's size excludes. */
  readonly stages: readonly StageTiming[];
  /** Clock time at least one run covers. */
  readonly workingMs: number;
  /** The rest of the time since the first run started. */
  readonly waitingMs: number;
}

export interface StageTimelineInput {
  readonly view: Pick<TaskView, 'driverAlive' | 'driverStartedAt' | 'task'>;
  /** After configForTask. */
  readonly config: Pick<FactoryConfig, 'personas' | 'workflow'>;
  /** Read only for `resume` events with `from`. */
  readonly events: readonly InboxEvent[];
  readonly now: Date;
}

/** A run with its times in epoch milliseconds. */
interface TimedRun {
  readonly run: RunRecord;
  readonly startMs: number;
  readonly endMs: number;
  readonly state: StageRunState;
}

interface Visits {
  /** Send-backs per stage that failed. */
  readonly sendBacks: ReadonlyMap<string, number>;
  /** Ids of the runs in visits that a send-back started. */
  readonly afterSendBack: ReadonlySet<string>;
}

/** What every stage of one timeline is timed with. */
interface TimelineContext {
  readonly input: StageTimelineInput;
  readonly runs: readonly TimedRun[];
  readonly visits: Visits;
  /** Epoch milliseconds; time after it does not count. */
  readonly endMs: number;
}

/** A finished task stops at its last update; any other runs to now. */
function timelineEndMs({ view, now }: StageTimelineInput): number {
  return TERMINAL_STATUSES.has(view.task.status) ? Date.parse(view.task.updatedAt) : now.getTime();
}

/** The driver at work started the run and has not ended it. */
function isLive(run: RunRecord, { driverAlive, driverStartedAt }: StageTimelineInput['view']): boolean {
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
function runEndMs(run: RunRecord, { view, now }: StageTimelineInput): number {
  const startMs = Date.parse(run.startedAt);
  if (run.endedAt !== undefined) {
    return startMs + (runWallMs(run) ?? 0);
  }
  if (isLive(run, view)) {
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

function ownState(run: RunRecord, personas: FactoryConfig['personas']): StageRunState {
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

function runState(run: RunRecord, earlier: readonly TimedRun[], { view, config }: StageTimelineInput): StageRunState {
  if (run.endedAt === undefined) {
    return isLive(run, view) ? 'running' : 'stopped';
  }
  if (run.verdict !== undefined || run.sessionId === undefined) {
    return ownState(run, config.personas);
  }

  const followed = earlier.findLast(
    ({ run: { stage, persona, sessionId } }) =>
      stage === run.stage && persona === run.persona && sessionId === run.sessionId
  );

  return followed !== undefined && keepsResultOf(run, followed.run) ? followed.state : ownState(run, config.personas);
}

/** The runs that did something, in the order they were recorded. */
function timedRuns(input: StageTimelineInput): TimedRun[] {
  const timed: TimedRun[] = [];

  for (const run of input.view.task.runs) {
    const startMs = Date.parse(run.startedAt);
    if (run.kind !== 'skipped' && Number.isFinite(startMs)) {
      timed.push({ run, startMs, endMs: runEndMs(run, input), state: runState(run, timed, input) });
    }
  }

  return timed;
}

/** One stop of the task on its way through the workflow: a run, or at the end the stage it stands at. */
interface Step {
  readonly stage: string;
  readonly startMs: number;
  readonly runId: string | undefined;
}

function taskSteps(runs: readonly TimedRun[], stage: string): Step[] {
  const ran = runs.map(({ run, startMs }) => ({ stage: run.stage, startMs, runId: run.runId }));

  return [...ran, { stage, startMs: Number.POSITIVE_INFINITY, runId: undefined }];
}

/** Says whether a move between two steps is a stage sending the task back, not a person resuming it from an earlier one. */
function sendBackTest({ config, events }: StageTimelineInput): (from: Step, to: Step) => boolean {
  const order = config.workflow.stages.map(stage => stage.name);

  const reentries = events.flatMap(event =>
    event.type === 'resume' && event.from !== undefined ? [Date.parse(event.at)] : []
  );

  return (from, to) =>
    order.includes(to.stage) &&
    order.indexOf(to.stage) < order.indexOf(from.stage) &&
    !reentries.some(at => at > from.startMs && at <= to.startMs);
}

function taskVisits(runs: readonly TimedRun[], input: StageTimelineInput): Visits {
  const isSendBack = sendBackTest(input);
  const sendBacks = new Map<string, number>();
  const afterSendBack = new Set<string>();
  let previous: Step | undefined;
  let sentBack = false;

  for (const step of taskSteps(runs, input.view.task.stage)) {
    if (previous !== undefined && previous.stage !== step.stage) {
      sentBack = isSendBack(previous, step);
      if (sentBack) {
        sendBacks.set(previous.stage, (sendBacks.get(previous.stage) ?? 0) + 1);
      }
    }
    if (sentBack && step.runId !== undefined) {
      afterSendBack.add(step.runId);
    }
    previous = step;
  }

  return { sendBacks, afterSendBack };
}

/** The time each run adds to what earlier ones cover, by run id; sums to the time at least one of them covers. */
function addedTimes(runs: readonly TimedRun[], timelineEnd: number): ReadonlyMap<string, number> {
  const added = new Map<string, number>();
  let covered = Number.NEGATIVE_INFINITY;

  for (const { run, startMs, endMs } of runs.toSorted((a, b) => a.startMs - b.startMs)) {
    const end = Math.min(endMs, timelineEnd);
    added.set(run.runId, Math.max(0, end - Math.max(startMs, covered)));
    covered = Math.max(covered, end);
  }

  return added;
}

function coveredMs(runs: readonly TimedRun[], timelineEnd: number): number {
  return [...addedTimes(runs, timelineEnd).values()].reduce((sum, ms) => sum + ms, 0);
}

function wallMsOf(runs: readonly TimedRun[], timelineEnd: number): number | undefined {
  return runs.length === 0 ? undefined : coveredMs(runs, timelineEnd);
}

function stageAgents(stage: Stage, { input, runs, endMs }: TimelineContext): StageAgentTiming[] {
  const { task } = input.view;
  const latest = new Map(latestRound(task.runs, stage.name).map(run => [run.persona, run.runId]));
  const entries = personaEntries(stage).filter(entry => stageFitsSize(entry, task) || latest.has(entry.persona));
  if (entries.length < 2) {
    return [];
  }

  return entries.map(({ persona }) => {
    const own = runs.filter(({ run }) => run.stage === stage.name && run.persona === persona);
    const last = own.find(({ run }) => run.runId === latest.get(persona));

    return { persona, wallMs: wallMsOf(own, endMs), state: last?.state ?? 'waiting' };
  });
}

function runTimings(runs: readonly TimedRun[], { visits, endMs }: TimelineContext): StageRunTiming[] {
  const added = addedTimes(runs, endMs);

  return runs.map(({ run, startMs, endMs: runEnd, state }) => ({
    runId: run.runId,
    kind: run.kind,
    persona: run.persona,
    startedAt: run.startedAt,
    durationMs: runEnd - startMs,
    addedMs: added.get(run.runId) ?? 0,
    state,
    afterSendBack: visits.afterSendBack.has(run.runId),
  }));
}

function stageTiming(progress: { name: string; state: StageState }, context: TimelineContext): StageTiming {
  const { name, state } = progress;
  const runs = context.runs.filter(({ run }) => run.stage === name);
  const stage = context.input.config.workflow.stages.find(candidate => candidate.name === name);

  return {
    stage: name,
    state,
    wallMs: wallMsOf(runs, context.endMs),
    runCount: runs.filter(({ run }) => run.kind !== 'setup').length,
    sendBacks: context.visits.sendBacks.get(name) ?? 0,
    runs: runTimings(runs, context),
    agents: state === 'current' && stage !== undefined ? stageAgents(stage, context) : [],
  };
}

export function buildStageTimeline(input: StageTimelineInput): StageTimeline {
  const { task } = input.view;
  const runs = timedRuns(input);
  const endMs = timelineEndMs(input);
  const context: TimelineContext = { input, runs, visits: taskVisits(runs, input), endMs };

  const workingMs = coveredMs(runs, endMs);
  const elapsedMs = runs.length === 0 ? 0 : endMs - Math.min(...runs.map(({ startMs }) => startMs));

  return {
    stages: stageStates(taskStageStrip(input.config.workflow, task), task).map(stage => stageTiming(stage, context)),
    workingMs,
    waitingMs: Math.max(0, elapsedMs - workingMs),
  };
}
