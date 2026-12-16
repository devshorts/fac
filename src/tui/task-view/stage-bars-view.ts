import type { StageAgentTiming, StageRunTiming, StageTimeline, StageTiming } from '../../views/stage-timeline.js';
import type { Tone } from '../text/theme.js';
import type { StageTimelineDrawing, StageTimelineView } from './stage-timeline-view.js';

import { formatDuration } from '../../views/duration-label.js';
import { costLabel, tokensLabel } from '../../views/task-stats.js';
import { clamp } from '../clamp.js';
import { EMPTY_LINE, span, type Span, type SpanStyle, spansWidth, type StyledLine } from '../text/styled-text.js';
import { clipSpans, truncateText } from '../text/word-wrap.js';

const MARKER_COLUMNS = 2;
const AGENT_INDENT = 2;
const GAP = '  ';
const MIN_TIME_COLUMNS = 6;
const MIN_BAR_COLUMNS = 8;
const NO_TIME = '-';
/** Follows the cost of a stage while one of its runs is in progress: a run reports its cost when it ends. */
const STILL_COUNTING = '+';

const LEGEND: StyledLine = {
  spans: [
    span(' ', 'text', { background: 'greenDark' }),
    span(' ', 'text', { background: 'green' }),
    span(' one shade per run  ', 'dim'),
    span(' ', 'text', { background: 'yellow' }),
    span(' after a send-back  ', 'dim'),
    span(' ', 'text', { background: 'cyan' }),
    span(' running', 'dim'),
  ],
};

const AGENT_STATE_STYLES: Record<StageAgentTiming['state'], { tone: Tone; style?: SpanStyle }> = {
  passed: { tone: 'green' },
  running: { tone: 'cyan', style: { bold: true } },
  failed: { tone: 'red' },
  stopped: { tone: 'yellow' },
  waiting: { tone: 'dim' },
};

/** A piece of a bar: one run, with the setup that led to it. */
interface Segment {
  readonly ms: number;
  readonly tone: Tone;
}

/** A row before the columns have widths. */
interface BarRow {
  readonly marker: string;
  readonly name: Span;
  readonly time: Span;
  /** undefined: an agent row; costs are per stage. */
  readonly cost: Span | undefined;
  readonly stillCounting: boolean;
  readonly wallMs: number;
  readonly segments: readonly Segment[];
  readonly remark: Span | undefined;
}

interface BarColumns {
  readonly name: number;
  readonly time: number;
  readonly cost: number;
  readonly bar: number;
  readonly remark: number;
  readonly longestMs: number;
}

/** One bar per stage, all on the scale of the longest stage; under the current one its runs, tokens and agents. */
export class StageBarsView implements StageTimelineView {
  draw(timeline: StageTimeline, size: { readonly columns: number; readonly rows: number }): StageTimelineDrawing {
    const rows = timeline.stages.flatMap(stage => [stageRow(stage), ...stage.agents.map(agentRow)]);
    const columns = barColumns(rows, size.columns);

    const bars = timeline.stages.flatMap(stage =>
      [
        rowSpans(stageRow(stage), columns),
        ...detailRows(stage),
        ...stage.agents.map(agent => rowSpans(agentRow(agent), columns)),
      ].map(spans => ({ spans: clipSpans(spans, size.columns) }))
    );

    const hasRun = timeline.stages.some(({ wallMs }) => wallMs !== undefined);
    const legend = hasRun ? legendLines({ free: size.rows - bars.length, columns: size.columns }) : [];

    return { lines: [...bars, ...legend], currentRows: currentRows(timeline.stages) };
  }
}

function legendLines({ free, columns }: { free: number; columns: number }): StyledLine[] {
  const legend = { spans: clipSpans(LEGEND.spans, columns) };

  return free >= 2 ? [EMPTY_LINE, legend] : [legend];
}

function currentRows(stages: readonly StageTiming[]): StageTimelineDrawing['currentRows'] {
  const index = stages.findIndex(({ state }) => state === 'current');
  const current = stages[index];
  if (current === undefined) {
    return undefined;
  }

  // Only the current stage has rows under its own.
  return { first: index, last: index + detailRows(current).length + current.agents.length };
}

/** The run count and tokens of the current stage, once it has a run. */
function detailRows(stage: StageTiming): Span[][] {
  if (stage.state !== 'current' || stage.runCount === 0) {
    return [];
  }
  const indent = ' '.repeat(MARKER_COLUMNS + AGENT_INDENT);

  return [[span(`${indent}${runCountLabel(stage)}, ${tokensLabel(stage.usage)}`, 'dim')]];
}

/** Names the models only when the runs used more than one, which leaves the bars their room. */
function runCountLabel({ runCount, models }: StageTiming): string {
  const runs = runCount === 1 ? '1 run' : `${runCount} runs`;

  return models.length > 1 ? `${runs} (${models.join(', ')})` : runs;
}

function stageRow(stage: StageTiming): BarRow {
  const isCurrent = stage.state === 'current';
  const currentStyle: SpanStyle = isCurrent ? { bold: true } : {};
  const ranTone = isCurrent ? 'cyan' : 'text';
  const remark = stageRemark(stage);

  return {
    marker: isCurrent ? '>' : '',
    name: span(stage.stage, stageNameTone(stage), currentStyle),
    time: stage.wallMs === undefined ? span(NO_TIME, 'dim') : span(formatDuration(stage.wallMs), ranTone, currentStyle),
    cost: span(costLabel(stage.usage.costUsd), stage.usage.costUsd === undefined ? 'dim' : ranTone, currentStyle),
    stillCounting: stage.runs.some(({ state }) => state === 'running'),
    wallMs: stage.wallMs ?? 0,
    segments: runSegments(stage.runs),
    remark: remark === '' ? undefined : span(remark, 'dim'),
  };
}

function stageNameTone({ state }: StageTiming): Tone {
  if (state === 'current') {
    return 'cyan';
  }

  return state === 'done' ? 'green' : 'dim';
}

/** The current stage shows its run count on its detail row instead. */
function stageRemark(stage: StageTiming): string {
  const { state, runCount, sendBacks } = stage;
  const runs = runCount > 1 && state !== 'current' ? [runCountLabel(stage)] : [];
  const sentBack = sendBacks === 1 ? ['sent back once'] : [`sent back ${sendBacks} times`];

  return [...runs, ...(sendBacks > 0 ? sentBack : [])].join(', ');
}

function agentRow(agent: StageAgentTiming): BarRow {
  const { tone, style } = AGENT_STATE_STYLES[agent.state];
  const ran = agent.wallMs !== undefined;

  return {
    marker: '',
    name: span(`${' '.repeat(AGENT_INDENT)}${agent.persona}`, 'magenta'),
    time: ran ? span(formatDuration(agent.wallMs), 'text') : span(NO_TIME, 'dim'),
    cost: undefined,
    stillCounting: false,
    wallMs: agent.wallMs ?? 0,
    segments: ran ? [{ ms: agent.wallMs, tone: agentBarTone(agent.state) }] : [],
    remark: span(agent.state, tone, style),
  };
}

function agentBarTone(state: StageAgentTiming['state']): Tone {
  if (state === 'running') {
    return 'cyan';
  }

  return state === 'failed' ? 'red' : 'greenDark';
}

/** One segment per run; a setup run adds its time to the run after it, and stands alone while there is none. */
function runSegments(runs: readonly StageRunTiming[]): Segment[] {
  const segments: Segment[] = [];
  let setupMs = 0;

  for (const [index, run] of runs.entries()) {
    const ms = setupMs + run.addedMs;
    const joinsNext = run.kind === 'setup' && index < runs.length - 1;
    if (!joinsNext) {
      segments.push({ ms, tone: runTone(run, segments.length) });
    }
    setupMs = joinsNext ? ms : 0;
  }

  return segments;
}

function runTone({ state, afterSendBack }: StageRunTiming, index: number): Tone {
  if (state === 'running') {
    return 'cyan';
  }
  if (afterSendBack) {
    return 'yellow';
  }

  return index % 2 === 0 ? 'greenDark' : 'green';
}

/** The bar takes what the other columns leave; below its minimum the remarks give way. */
function barColumns(rows: readonly BarRow[], width: number): BarColumns {
  const name = Math.max(0, ...rows.map(row => row.name.text.length));
  const time = Math.max(MIN_TIME_COLUMNS, ...rows.map(row => row.time.text.length));
  const cost = Math.max(0, ...rows.map(row => row.cost?.text.length ?? 0));
  const remark = Math.max(0, ...rows.map(row => (row.remark === undefined ? 0 : GAP.length + row.remark.text.length)));
  const free = width - MARKER_COLUMNS - name - GAP.length - time - GAP.length - cost - GAP.length;
  const bar = Math.max(MIN_BAR_COLUMNS, free - remark);

  return {
    name,
    time,
    cost,
    bar,
    remark: Math.max(0, free - bar - GAP.length),
    longestMs: Math.max(1, ...rows.map(row => row.wallMs)),
  };
}

function rowSpans(row: BarRow, columns: BarColumns): Span[] {
  const bar = barSpans(row, columns);
  const mark = row.stillCounting ? STILL_COUNTING : '';
  const cost = row.cost ?? span('', 'text');

  const head = [
    span(row.marker.padEnd(MARKER_COLUMNS), 'cyan', { bold: true }),
    { ...row.name, text: row.name.text.padEnd(columns.name) },
    span(GAP, 'text'),
    { ...row.time, text: row.time.text.padStart(columns.time) },
    span(GAP, 'text'),
    { ...cost, text: `${cost.text.padStart(columns.cost)}${mark}` },
  ];

  // The mark takes a column of the gap, so that the costs stay aligned.
  const barGap = span(GAP.slice(mark.length), 'text');
  const remark = row.remark === undefined ? '' : truncateText(row.remark.text, columns.remark);
  if (row.remark === undefined || remark === '') {
    return bar.length === 0 ? head : [...head, barGap, ...bar];
  }
  const padding = ' '.repeat(columns.bar - spansWidth(bar));

  return [...head, barGap, ...bar, span(`${padding}${GAP}`, 'text'), { ...row.remark, text: remark }];
}

function barSpans({ wallMs, segments }: BarRow, { bar, longestMs }: BarColumns): Span[] {
  if (segments.length === 0) {
    return [];
  }
  const cells = clamp(Math.max(Math.round((wallMs / longestMs) * bar), segments.length), 1, bar);
  const shown = segments.slice(-cells);

  return segmentCells(shown, cells).map((count, index) =>
    span(' '.repeat(count), 'text', { background: shown[index]?.tone ?? 'greenDark' })
  );
}

/** Cells per segment: one each, and the rest by time, placed so that rounding never loses or adds a cell. */
function segmentCells(segments: readonly Segment[], cells: number): number[] {
  const total = Math.max(
    1,
    segments.reduce((sum, { ms }) => sum + ms, 0)
  );

  const spare = cells - segments.length;
  let elapsedMs = 0;

  return segments.map(({ ms }) => {
    const before = Math.round((elapsedMs / total) * spare);
    elapsedMs += ms;

    return 1 + Math.round((elapsedMs / total) * spare) - before;
  });
}
