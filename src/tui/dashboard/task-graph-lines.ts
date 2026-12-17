import type { TaskListContent } from './task-list-content.js';
import type { TaskFold, TaskListEntry } from './task-list-window.js';

import { rowStatusLabel } from '../../views/task-order.js';
import { span, type Span, spansWidth, type StyledLine } from '../text/styled-text.js';
import { clipSpans, truncateSpans, truncateText } from '../text/word-wrap.js';
import { cell, filledLine, ID_WIDTH, MIN_TITLE_WIDTH, stageStatusWidths, statusTone } from './task-list-lines.js';

/** The character dependencyGraphRows draws for the task of a row. */
const NODE = 'o';

export const FOLD_MARKER_WIDTH = 3;
const FOLD_MARKERS: Readonly<Record<TaskFold['kind'], string>> = { none: '   ', expanded: '[-]', collapsed: '[+]' };
/** The marker with a space on each side. */
const FOLD_CELL_WIDTH = FOLD_MARKER_WIDTH + 2;

export interface TaskGraphColumns {
  /** Longest lane text, at most half the width. */
  readonly lanes: number;
  /** Both include the two-space gap. */
  readonly stage: number;
  readonly status: number;
}

type GraphEntry = Extract<TaskListEntry, { kind: 'link' | 'task' }>;
type TaskEntry = Extract<TaskListEntry, { kind: 'task' }>;

interface GraphLineRequest {
  readonly entry: GraphEntry;
  readonly columns: TaskGraphColumns;
  readonly width: number;
  readonly selected: boolean;
  /** Linked to the selected task. */
  readonly highlighted: boolean;
}

function lanesOf(entry: TaskListEntry): string {
  if (entry.kind === 'heading') {
    return '';
  }

  return (entry.kind === 'link' ? entry.lanes : entry.node?.lanes) ?? '';
}

/** Columns sized over every line of the graph, so they do not move while it scrolls. */
export function taskGraphColumns(content: TaskListContent, width: number): TaskGraphColumns {
  const longest = Math.max(0, ...content.entries.map(entry => lanesOf(entry).length));
  const lanes = Math.min(longest, Math.floor(width / 2));
  const room = width - lanes - FOLD_CELL_WIDTH - ID_WIDTH - MIN_TITLE_WIDTH;

  return { lanes, ...stageStatusWidths(content.rows, room) };
}

/** Text column of the fold marker, after the lanes and a space. */
export function foldMarkerColumn(columns: TaskGraphColumns): number {
  return columns.lanes + 1;
}

/** Dim lines with the task's node in the tone of its status; a node past the cut is not drawn. */
function laneSpans(entry: TaskEntry, columns: TaskGraphColumns): Span[] {
  const lanes = truncateText(lanesOf(entry), columns.lanes).padEnd(foldMarkerColumn(columns));
  const node = lanes.indexOf(NODE);
  if (node < 0) {
    return [span(lanes, 'dim')];
  }

  return [
    span(lanes.slice(0, node), 'dim'),
    span(NODE, statusTone(entry.row.view)),
    span(lanes.slice(node + 1), 'dim'),
  ].filter(piece => piece.text !== '');
}

/** How many tasks a collapsed row hides, and a mark when one of them needs a person. */
function hiddenSpans(fold: TaskFold): Span[] {
  if (fold.kind !== 'collapsed') {
    return [];
  }

  return [span(`${fold.hiddenCount} hidden `, 'dim'), ...(fold.needsYou ? [span('! ', 'yellow', { bold: true })] : [])];
}

/** The title and the parent link within `width`; the title is cut first. */
function titleSpans(entry: TaskEntry, request: { width: number; highlighted: boolean }): Span[] {
  const { node, row } = entry;
  const link = node?.parent === undefined ? [] : [span(` (part of ${node.parent})`, 'dim')];
  const title = span(row.view.task.title, request.highlighted ? 'cyan' : 'text');
  const fitted = truncateSpans([title], request.width - spansWidth(link));

  return [...fitted, ...truncateSpans(link, request.width - spansWidth(fitted))];
}

function taskSpans(entry: TaskEntry, { columns, width, highlighted }: GraphLineRequest): Span[] {
  const { view } = entry.row;
  const fold = entry.node?.fold ?? { kind: 'none' };

  const fixed = clipSpans(
    [
      ...laneSpans(entry, columns),
      span(`${FOLD_MARKERS[fold.kind]} `, 'dim'),
      span(view.task.id.padEnd(ID_WIDTH), highlighted ? 'cyan' : 'bright', { bold: true }),
      span(cell(view.task.stage, columns.stage), 'text'),
      span(cell(rowStatusLabel(entry.row), columns.status), statusTone(view)),
      ...hiddenSpans(fold),
    ],
    width
  );

  return [...fixed, ...titleSpans(entry, { width: width - spansWidth(fixed), highlighted })];
}

/** One line of the task graph: the lanes, then fold marker, id, stage, status and title of a task. The selected row is filled. */
export function taskGraphLine(request: GraphLineRequest): StyledLine {
  const { entry, columns, width, selected } = request;
  if (entry.kind === 'link') {
    return { spans: [span(truncateText(entry.lanes, columns.lanes), 'dim')] };
  }
  const spans = taskSpans(entry, request);

  return selected ? filledLine(spans, width) : { spans };
}
