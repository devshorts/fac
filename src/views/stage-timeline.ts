import type { InboxEvent, RunKind, RunUsage } from '../tasks/task-state.js';

import { personaEntries, type Stage } from '../config/schema.js';
import { stageFitsSize } from '../engine/workflow/stage-skip.js';
import { latestRound } from '../tasks/latest-round.js';
import { runAgentLabel } from '../tasks/run-agent.js';
import { TERMINAL_STATUSES } from '../tasks/task-state.js';
import { taskVisits, type Visits } from './send-backs.js';
import { type StageState, stageStates, taskStageStrip } from './task-stages.js';
import { type StageStats, taskStats } from './task-stats.js';
import { type StageRunState, type TimedRun, timedRuns, type TimedRunsInput } from './timed-runs.js';

export interface StageRunTiming {
  readonly runId: string;
  /** 'setup' and 'before-gate' are kept, 'skipped' is dropped. */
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
  /** Folder of the scope the agent reviews; absent for every other agent. */
  readonly scope?: string;
  /** Over every round of the stage; undefined: never ran. */
  readonly wallMs: number | undefined;
  /** waiting: has no run in the latest round. */
  readonly state: StageRunState | 'waiting';
}

export interface StageTiming {
  readonly stage: string;
  readonly state: StageState;
  /** Clock time at least one run covers, setup and before-gate included; undefined: never ran. */
  readonly wallMs: number | undefined;
  /** From taskStats, as in the RUNS column of `fac stats`: every run but skipped ones, setup and before-gate included. */
  readonly runCount: number;
  /** Times this stage sent the task back to an earlier one. */
  readonly sendBacks: number;
  /** From taskStats. A run reports its usage when it ends, so a run in progress adds none. */
  readonly usage: RunUsage;
  /** From taskStats: the distinct models its runs used, in first-run order. */
  readonly models: readonly string[];
  readonly runs: readonly StageRunTiming[];
  /**
   * The personas in list order, then the scope runs in the order they first ran, when the stage has at least two and
   * is current or has a run; else [].
   */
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
  /** From taskStats: over every run of the task, also of stages not listed here. */
  readonly usage: RunUsage;
}

export interface StageTimelineInput extends TimedRunsInput {
  /** Read only for `resume` events with `from`. */
  readonly events: readonly InboxEvent[];
}

/** What every stage of one timeline is timed with. */
interface TimelineContext {
  readonly input: StageTimelineInput;
  readonly runs: readonly TimedRun[];
  readonly visits: Visits;
  readonly statsByStage: ReadonlyMap<string, StageStats>;
  /** Epoch milliseconds; time after it does not count. */
  readonly endMs: number;
}

/** A finished task stops at its last update; any other runs to now. */
function timelineEndMs({ view, now }: StageTimelineInput): number {
  return TERMINAL_STATUSES.has(view.task.status) ? Date.parse(view.task.updatedAt) : now.getTime();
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
  const latest = new Map(latestRound(task.runs, stage.name).map(run => [runAgentLabel(run), run.runId]));
  const entries = personaEntries(stage).filter(entry => stageFitsSize(entry, task) || latest.has(entry.persona));
  const agents = [...entries.map(({ persona }) => ({ persona })), ...scopeAgents(stage.name, runs)];
  if (agents.length < 2) {
    return [];
  }

  return agents.map(agent => {
    const label = runAgentLabel(agent);
    const own = runs.filter(({ run }) => run.stage === stage.name && runAgentLabel(run) === label);
    const last = own.find(({ run }) => run.runId === latest.get(label));

    return { ...agent, wallMs: wallMsOf(own, endMs), state: last?.state ?? 'waiting' };
  });
}

/** Each persona and scope of the stage's scope runs, in the order they first ran. */
function scopeAgents(stage: string, runs: readonly TimedRun[]): { persona: string; scope: string }[] {
  const agents = new Map<string, { persona: string; scope: string }>();

  for (const { run } of runs) {
    const { persona, scope } = run;
    if (run.stage === stage && persona !== undefined && scope !== undefined) {
      agents.set(runAgentLabel({ persona, scope }) ?? persona, { persona, scope });
    }
  }

  return [...agents.values()];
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
  const stats = context.statsByStage.get(name);
  const stage = context.input.config.workflow.stages.find(candidate => candidate.name === name);

  return {
    stage: name,
    state,
    wallMs: wallMsOf(runs, context.endMs),
    runCount: stats?.runs ?? 0,
    sendBacks: context.visits.sendBacks.get(name) ?? 0,
    usage: stats?.usage ?? {},
    models: stats?.models ?? [],
    runs: runTimings(runs, context),
    agents: stage !== undefined && (state === 'current' || runs.length > 0) ? stageAgents(stage, context) : [],
  };
}

export function buildStageTimeline(input: StageTimelineInput): StageTimeline {
  const { task } = input.view;
  const runs = timedRuns(input);
  const endMs = timelineEndMs(input);
  const order = input.config.workflow.stages.map(({ name }) => name);
  const visits = taskVisits(runs, { order, stage: task.stage, events: input.events });
  const stats = taskStats(task, order);
  const statsByStage = new Map(stats.stages.map(stage => [stage.stage, stage]));
  const context: TimelineContext = { input, runs, visits, statsByStage, endMs };

  const workingMs = coveredMs(runs, endMs);
  const elapsedMs = runs.length === 0 ? 0 : endMs - Math.min(...runs.map(({ startMs }) => startMs));

  return {
    stages: stageStates(taskStageStrip(input.config.workflow, task), task).map(stage => stageTiming(stage, context)),
    workingMs,
    waitingMs: Math.max(0, elapsedMs - workingMs),
    usage: stats.total.usage,
  };
}
