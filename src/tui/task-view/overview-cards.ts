import type { TaskState } from '../../tasks/task-state.js';
import type { SentBackReason } from '../../views/sent-back-reason.js';
import type { StageTimeline } from '../../views/stage-timeline.js';
import type { WorktreeChangesRead } from '../dashboard/use-worktree-changes.js';
import type { OverviewCard } from './overview-card-specs.js';
import type { RowRange, StageTimelineDrawing } from './stage-timeline-view.js';
import type { TaskViewModel } from './task-view-model.js';

import { onOneLine } from '../../config/parsing/one-line.js';
import { briefLead } from '../../tasks/pr-body-sources.js';
import { currentWork } from '../../views/current-work.js';
import { formatDuration } from '../../views/duration-label.js';
import { sentBackReason } from '../../views/sent-back-reason.js';
import { shorterTimelineSummaries, timelineSummary } from '../../views/stage-bars.js';
import { costLabel, taskStats } from '../../views/task-stats.js';
import { renderMarkdown } from '../text/markdown-lines.js';
import { span, type Span, type StyledLine } from '../text/styled-text.js';
import { terminalText } from '../text/terminal-text.js';
import { labelledRow, wrapSpans } from '../text/word-wrap.js';
import { changesLines } from './changes-lines.js';
import { artifactLines } from './task-view-model.js';

/** What one Overview card shows, before it is cut to the rows of the card. */
export interface CardBody {
  readonly lines: readonly StyledLine[];
  /** Dim, after the title. */
  readonly subtitle?: string | undefined;
  /** Longest first. The first that fits replaces a subtitle too long for the heading; the last when none fits. */
  readonly shorterSubtitles?: readonly string[];
  /** The row of each selectable link. */
  readonly selectableRows?: readonly number[];
  /** Rows to keep in view until the user scrolls the card. */
  readonly keepVisible?: RowRange | undefined;
}

/** The Overview card bodies, built once per render. */
export type OverviewCards = Readonly<Record<OverviewCard, CardBody>>;

/** Every card whose text does not depend on the rows it gets. */
export type OverviewTextCards = Omit<OverviewCards, 'stageTimes'>;

/** Spaces between a name or label and its value. */
const LABEL_GAP = 2;
/** Rows a wrapped finding or decision continues on start this far in, under its text. */
const BULLET_INDENT = 2;

export interface OverviewCardSources {
  readonly model: TaskViewModel;
  readonly timeline: StageTimeline;
  /** undefined: the first read has not finished. */
  readonly changes: WorktreeChangesRead | undefined;
  /** Text columns of each card. */
  readonly widths: Readonly<Record<OverviewCard, number>>;
}

export function overviewTextCards({ model, timeline, changes, widths }: OverviewCardSources): OverviewTextCards {
  return {
    sentBack: sentBackCard(model.overview, widths.sentBack),
    now: { lines: currentWorkLines(model.overview, timeline.stages, widths.now) },
    changes: { lines: changesLines(changes, widths.changes) },
    links: linksCard(model, widths.links),
    decisions: { lines: decisionLines(model.decisions, widths.decisions) },
    brief: { lines: briefLines(model.brief, widths.brief) },
  };
}

export function stageTimesCard(timeline: StageTimeline, drawing: StageTimelineDrawing): CardBody {
  return {
    lines: drawing.lines,
    subtitle: timelineSummary(timeline),
    shorterSubtitles: shorterTimelineSummaries(timeline),
    keepVisible: drawing.currentRows,
  };
}

/** The cards with nothing to say: one line with the title and the body, and no border. */
export function compactCards({ overview: { view, config } }: TaskViewModel): readonly OverviewCard[] {
  return sentBackReason({ config, task: view.task }) === undefined ? ['sentBack'] : [];
}

/** A dim sentence, for a card with nothing to show. */
function emptyLines(text: string, width: number): StyledLine[] {
  return wrapSpans([span(text, 'dim')], { width, indent: 0 });
}

function sentBackCard({ view, config }: TaskViewModel['overview'], width: number): CardBody {
  const reason = sentBackReason({ config, task: view.task });

  return reason === undefined
    ? { lines: emptyLines('--', width) }
    : { lines: sentBackLines(reason, width), subtitle: stoppedLabel(view.task) };
}

/**
 * Set when the last failure blocked the task instead of sending it back. A failed task has no label: a stage error keeps
 * the `lastFailure` of an earlier send-back.
 */
function stoppedLabel({ lastFailure, stage, status }: TaskState): string | undefined {
  return status === 'blocked' && lastFailure?.stage === stage ? 'blocked, not sent back' : undefined;
}

function sentBackLines({ stage, reason, findings }: SentBackReason, width: number): StyledLine[] {
  const heading = wrapSpans(
    [span(`${stage}:`, 'text', { bold: true }), span(` ${terminalText(onOneLine(reason))}`, 'text')],
    {
      width,
      indent: 0,
    }
  );

  const excerpts = findings.flatMap(({ file, lines }) => [
    ...(findings.length > 1 && file !== undefined
      ? wrapSpans([span(terminalText(file), 'dim')], { width, indent: 0 })
      : []),
    ...lines.flatMap(line => wrapSpans([span(terminalText(line), 'text')], { width, indent: BULLET_INDENT })),
  ]);

  return [...heading, ...excerpts];
}

interface WorkRow {
  readonly label: string;
  readonly labelTone: 'dim' | 'magenta';
  readonly value: Span;
}

function currentWorkLines(
  { view, config }: TaskViewModel['overview'],
  stages: StageTimeline['stages'],
  width: number
): StyledLine[] {
  const { running, waitsFor, sendBacks, next } = currentWork({ view, config, stages });

  const fact = (label: string, text: string | undefined): WorkRow[] =>
    text === undefined ? [] : [{ label, labelTone: 'dim', value: span(text, 'text') }];

  const rows: WorkRow[] = [
    ...running.map(({ name, elapsedMs }) => ({
      label: name,
      labelTone: 'magenta' as const,
      value: span(formatDuration(elapsedMs), 'cyan', { bold: true }),
    })),
    ...fact('waits for', waitsFor),
    ...fact('send-backs', sendBacks === undefined ? undefined : `${sendBacks.used} of ${sendBacks.max} used`),
    ...fact('next', next),
  ];

  const labelWidth = Math.max(...rows.map(({ label }) => label.length)) + LABEL_GAP;

  return rows.flatMap(({ label, labelTone, value }) => labelledRow(label, [value], { labelWidth, width, labelTone }));
}

function linksCard({ artifacts, overview }: TaskViewModel, width: number): CardBody {
  const { costUsd } = taskStats(overview.view.task, []).total.usage;

  return { ...artifactLines(artifacts, width), subtitle: `cost ${costLabel(costUsd)}` };
}

/** `text` after a green plus, without its terminal escape sequences. */
export function settledLines(text: string, width: number): StyledLine[] {
  return wrapSpans([span('+', 'green'), span(` ${terminalText(text)}`, 'text')], { width, indent: BULLET_INDENT });
}

function decisionLines(decisions: readonly string[], width: number): StyledLine[] {
  if (decisions.length === 0) {
    return emptyLines('None yet.', width);
  }

  return decisions.flatMap(decision => settledLines(decision, width));
}

/** The lead paragraph, or the whole brief when it has none. */
function briefLines(brief: readonly string[], width: number): StyledLine[] {
  const lead = briefLead(brief.join('\n'));
  const lines = renderMarkdown(lead === '' ? brief : lead.split('\n'), width);

  return lines.length === 0 ? emptyLines('No brief.md yet.', width) : lines;
}
