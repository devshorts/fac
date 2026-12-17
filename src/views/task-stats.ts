import type { RunRecord, RunUsage, TaskState, TaskStatus } from '../tasks/task-state.js';

import { addRunUsage } from '../tasks/run-usage.js';
import { runModelLabel } from './run-model-label.js';

/** Stage whose last exit-0 run marks a task as merged (name from defaults/factory.yaml). */
export const MERGE_STAGE = 'merge';

export interface StageTotals {
  /** Sum of runWallMs over runs where it is defined, milliseconds. */
  wallMs: number;
  /** Every run, including one still in progress. */
  runs: number;
  /** From task.loops; for a task total, the sum of all task.loops values. */
  loops: number;
  /** addRunUsage over the runs; a field is absent when no run reported it. */
  usage: RunUsage;
}

export interface StageStats extends StageTotals {
  stage: string;
  /** The distinct runModelLabel of its runs, in first-run order. */
  models: string[];
}

export interface StatsRow extends StageStats {
  /** Set only when the stage's runs name 2+ personas. */
  persona?: string;
}

export interface TaskStats {
  taskId: string;
  title: string;
  status: TaskStatus;
  /** Stages with at least one run: workflow order first, then unknown stages in first-run order. */
  stages: StageStats[];
  total: StageTotals;
  /** See timeToMergeMs; absent when the task has no qualifying merge run. */
  timeToMergeMs?: number;
}

export interface StageShare {
  stage: string;
  wallMs: number;
  /** wallMs / FactorySummary.totalWallMs, 0..1; 0 when totalWallMs is 0. */
  share: number;
}

export interface FactorySummary {
  taskCount: number;
  /** Tasks with status done. */
  doneTaskCount: number;
  /** Tasks with status cancelled; never counted as done. */
  cancelledTaskCount: number;
  /** Tasks with timeToMergeMs. */
  mergedTaskCount: number;
  /** Median of timeToMergeMs over merged tasks; absent when none. */
  medianTimeToMergeMs?: number;
  /** Sum of every task's total.wallMs. */
  totalWallMs: number;
  /** One per stage with runs in any task, same ordering rule as TaskStats.stages. */
  stageShares: StageShare[];
}

export interface FactoryStats {
  tasks: TaskStats[];
  summary: FactorySummary;
}

/**
 * run.durationMs when defined; else undefined when the run is in progress or a timestamp does not parse;
 * else max(0, endedAt - startedAt).
 */
export function runWallMs(run: RunRecord): number | undefined {
  if (run.durationMs !== undefined) {
    return run.durationMs;
  }
  if (run.endedAt === undefined) {
    return undefined;
  }

  return elapsedMs(run.startedAt, run.endedAt);
}

/** '$16.23', or '-' when no run reported a cost. */
export function costLabel(costUsd: number | undefined): string {
  return costUsd === undefined ? '-' : `$${costUsd.toFixed(2)}`;
}

const COMPACT_COUNT = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

function compactCount(count: number | undefined): string {
  return count === undefined ? '-' : COMPACT_COUNT.format(count);
}

/** '1.2M in, 12.3K out, 950 cache read', with '-' for a count no run reported. */
export function tokensLabel({ inputTokens, outputTokens, cacheReadTokens }: RunUsage): string {
  return `${compactCount(inputTokens)} in, ${compactCount(outputTokens)} out, ${compactCount(cacheReadTokens)} cache read`;
}

/** '1.2M in, 950 cache read': only the counts a run reported; undefined when it reported none. */
export function reportedTokensLabel({ inputTokens, outputTokens, cacheReadTokens }: RunUsage): string | undefined {
  const counts = [
    { count: inputTokens, unit: 'in' },
    { count: outputTokens, unit: 'out' },
    { count: cacheReadTokens, unit: 'cache read' },
  ].filter(({ count }) => count !== undefined);

  return counts.length === 0 ? undefined : counts.map(({ count, unit }) => `${compactCount(count)} ${unit}`).join(', ');
}

/** From task.createdAt to the endedAt of the last finished exit-0 run of MERGE_STAGE, clamped at 0. */
export function timeToMergeMs(task: TaskState): number | undefined {
  const merged = task.runs
    .filter(run => run.stage === MERGE_STAGE && run.exitCode === 0 && run.endedAt !== undefined)
    .at(-1);

  if (merged?.endedAt === undefined) {
    return undefined;
  }

  return elapsedMs(task.createdAt, merged.endedAt);
}

export function taskStats(task: TaskState, stageOrder: readonly string[]): TaskStats {
  const executed = executedRuns(task);
  const stages = runsByStage(task, stageOrder).map(({ stage, runs }) => stageStats(task, stage, runs));
  const totalLoops = Object.values(task.loops).reduce((sum, loops) => sum + loops, 0);
  const merge = timeToMergeMs(task);

  return {
    taskId: task.id,
    title: task.title,
    status: task.status,
    stages,
    total: stageTotals(executed, totalLoops),
    ...(merge === undefined ? {} : { timeToMergeMs: merge }),
  };
}

/** One row per stage, or per persona (first-run order) for a stage whose runs name 2+. Skipped runs excluded. */
export function statsRows(task: TaskState, stageOrder: readonly string[]): StatsRow[] {
  return runsByStage(task, stageOrder).flatMap(({ stage, runs }) => {
    const byPersona = groupRuns(runs, run => run.persona);
    const personas = [...byPersona.keys()].filter(persona => persona !== undefined);
    if (personas.length < 2) {
      return [stageStats(task, stage, runs)];
    }

    return [...byPersona].map(([persona, own]) => ({
      ...stageStats(task, stage, own),
      ...(persona === undefined ? {} : { persona }),
    }));
  });
}

export function factoryStats(tasks: readonly TaskState[], stageOrder: readonly string[]): FactoryStats {
  const stats = tasks.map(task => taskStats(task, stageOrder));
  const mergeTimes = stats.flatMap(task => (task.timeToMergeMs === undefined ? [] : [task.timeToMergeMs]));
  const medianTimeToMergeMs = median(mergeTimes);

  return {
    tasks: stats,
    summary: {
      taskCount: stats.length,
      doneTaskCount: countStatus(stats, 'done'),
      cancelledTaskCount: countStatus(stats, 'cancelled'),
      mergedTaskCount: mergeTimes.length,
      ...(medianTimeToMergeMs === undefined ? {} : { medianTimeToMergeMs }),
      totalWallMs: stats.reduce((sum, task) => sum + task.total.wallMs, 0),
      stageShares: stageShares(stats, stageOrder),
    },
  };
}

function countStatus(tasks: readonly TaskStats[], status: TaskStatus): number {
  return tasks.filter(task => task.status === status).length;
}

/** Mean of the two middle values for an even count; undefined when empty. */
export function median(values: readonly number[]): number | undefined {
  if (values.length === 0) {
    return undefined;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[middle];
  }

  return ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

function elapsedMs(from: string, to: string): number | undefined {
  const start = Date.parse(from);
  const end = Date.parse(to);
  if (!Number.isFinite(start) || !Number.isFinite(end)) {
    return undefined;
  }

  return Math.max(0, end - start);
}

/** Skipped stages started nothing, so they add no runs, time or usage. */
function executedRuns(task: TaskState): RunRecord[] {
  return task.runs.filter(run => run.kind !== 'skipped');
}

function groupRuns<Key>(runs: readonly RunRecord[], keyOf: (run: RunRecord) => Key): Map<Key, RunRecord[]> {
  const groups = new Map<Key, RunRecord[]>();

  for (const run of runs) {
    const key = keyOf(run);
    groups.set(key, [...(groups.get(key) ?? []), run]);
  }

  return groups;
}

function runsByStage(task: TaskState, stageOrder: readonly string[]): { stage: string; runs: RunRecord[] }[] {
  const byStage = groupRuns(executedRuns(task), run => run.stage);

  return orderStages([...byStage.keys()], stageOrder).map(stage => ({ stage, runs: byStage.get(stage) ?? [] }));
}

function stageStats(task: TaskState, stage: string, runs: readonly RunRecord[]): StageStats {
  return { stage, models: distinctModels(runs), ...stageTotals(runs, task.loops[stage] ?? 0) };
}

function stageTotals(runs: readonly RunRecord[], loops: number): StageTotals {
  return {
    wallMs: runs.reduce((sum, run) => sum + (runWallMs(run) ?? 0), 0),
    runs: runs.length,
    loops,
    usage: runs.reduce<RunUsage>((sum, run) => addRunUsage(sum, runUsage(run)), {}),
  };
}

function distinctModels(runs: readonly RunRecord[]): string[] {
  return [...new Set(runs.map(runModelLabel).filter(label => label !== undefined))];
}

function runUsage(run: RunRecord): RunUsage {
  const { inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens, costUsd } = run;

  return { inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens, costUsd };
}

/** Workflow stages in workflow order, then any other names in the order given. */
function orderStages(names: readonly string[], stageOrder: readonly string[]): string[] {
  const present = new Set(names);
  const known = stageOrder.filter(stage => present.has(stage));
  const workflow = new Set(stageOrder);

  return [...known, ...names.filter(name => !workflow.has(name))];
}

function stageShares(tasks: readonly TaskStats[], stageOrder: readonly string[]): StageShare[] {
  const wallByStage = new Map<string, number>();

  for (const stage of tasks.flatMap(task => task.stages)) {
    wallByStage.set(stage.stage, (wallByStage.get(stage.stage) ?? 0) + stage.wallMs);
  }
  const totalWallMs = [...wallByStage.values()].reduce((sum, wallMs) => sum + wallMs, 0);

  return orderStages([...wallByStage.keys()], stageOrder).map(stage => {
    const wallMs = wallByStage.get(stage) ?? 0;

    return { stage, wallMs, share: totalWallMs === 0 ? 0 : wallMs / totalWallMs };
  });
}
