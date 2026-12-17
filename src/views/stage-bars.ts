import type { PaletteColor } from './palette.js';
import type { StageAgentTiming, StageRunTiming, StageTimeline, StageTiming } from './stage-timeline.js';

import { formatDuration } from './duration-label.js';
import { costLabel, tokensLabel } from './task-stats.js';

/** The colors a bar is filled with. */
export type BarTone = Extract<PaletteColor, 'cyan' | 'green' | 'greenDark' | 'red' | 'yellow'>;

/** A piece of a bar: one run, with the setup that led to it. */
export interface BarSegment {
  readonly ms: number;
  readonly tone: BarTone;
  /** The run it stands for; absent when it stands for every run of an agent. */
  readonly runId?: string;
}

/** Follows the cost of a stage while one of its runs is in progress: a run reports its cost when it ends. */
export const STILL_COUNTING = '+';

/** One segment per run; a setup run adds its time to the run after it, and stands alone while there is none. */
export function runSegments(runs: readonly StageRunTiming[]): BarSegment[] {
  const segments: BarSegment[] = [];
  let setupMs = 0;

  for (const [index, run] of runs.entries()) {
    const ms = setupMs + run.addedMs;
    const joinsNext = run.kind === 'setup' && index < runs.length - 1;
    if (!joinsNext) {
      segments.push({ ms, tone: runTone(run, segments.length), runId: run.runId });
    }
    setupMs = joinsNext ? ms : 0;
  }

  return segments;
}

function runTone({ state, afterSendBack }: StageRunTiming, index: number): BarTone {
  if (state === 'running') {
    return 'cyan';
  }
  if (afterSendBack) {
    return 'yellow';
  }

  return index % 2 === 0 ? 'greenDark' : 'green';
}

/** One segment, or none when the agent never ran. */
export function agentSegments({ wallMs, state }: StageAgentTiming): BarSegment[] {
  return wallMs === undefined ? [] : [{ ms: wallMs, tone: agentTone(state) }];
}

function agentTone(state: StageAgentTiming['state']): BarTone {
  if (state === 'running') {
    return 'cyan';
  }

  return state === 'failed' ? 'red' : 'greenDark';
}

/** A run of the stage is in progress. */
export function isStillCounting({ runs }: StageTiming): boolean {
  return runs.some(({ state }) => state === 'running');
}

/** Names the models only when the runs used more than one, which leaves the bars their room. */
function runCountLabel({ runCount, models }: StageTiming): string {
  const runs = runCount === 1 ? '1 run' : `${runCount} runs`;

  return models.length > 1 ? `${runs} (${models.join(', ')})` : runs;
}

/**
 * "2 runs, sent back once"; undefined when there is nothing to say. The current stage has its run count in
 * currentStageDetail instead.
 */
export function stageRemark(stage: StageTiming): string | undefined {
  const { state, runCount, sendBacks } = stage;
  const runs = runCount > 1 && state !== 'current' ? [runCountLabel(stage)] : [];
  const sentBack = sendBacks === 1 ? ['sent back once'] : [`sent back ${sendBacks} times`];
  const parts = [...runs, ...(sendBacks > 0 ? sentBack : [])];

  return parts.length === 0 ? undefined : parts.join(', ');
}

/** "3 runs, 1.2M in, 12.3K out, 950 cache read"; undefined unless the stage is current and has a run. */
export function currentStageDetail(stage: StageTiming): string | undefined {
  return stage.state !== 'current' || stage.runCount === 0
    ? undefined
    : `${runCountLabel(stage)}, ${tokensLabel(stage.usage)}`;
}

function timelineFacts({ workingMs, waitingMs, usage }: StageTimeline): string[] {
  return [
    `${formatDuration(workingMs)} working`,
    `${formatDuration(waitingMs)} waiting`,
    `cost ${costLabel(usage.costUsd)}`,
  ];
}

/** "1m10s working, 30s waiting, cost $1.20". */
export function timelineSummary(timeline: StageTimeline): string {
  return timelineFacts(timeline).join(', ');
}

/** timelineSummary without its cost, then without its waiting time, then empty: for a heading with less room. */
export function shorterTimelineSummaries(timeline: StageTimeline): readonly string[] {
  const facts = timelineFacts(timeline);

  return [2, 1, 0].map(count => facts.slice(0, count).join(', '));
}
