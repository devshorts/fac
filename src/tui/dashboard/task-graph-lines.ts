import type { TaskListContent } from './task-list-content.js';
import type { TaskListEntry } from './task-list-window.js';

import { rowStatusLabel } from '../../views/task-order.js';
import { span, type Span, spansWidth, type StyledLine } from '../text/styled-text.js';
import { clipSpans, truncateSpans, truncateText } from '../text/word-wrap.js';
import {
  cell,
  COLUMN_GAP,
  filledLine,
  ID_WIDTH,
  MIN_TITLE_WIDTH,
  stageStatusWidths,
  statusTone,
} from './task-list-lines.js';

/** The character dependencyGraphRows draws for the task of a row. */
const NODE = 'o';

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
  const room = width - lanes - COLUMN_GAP - ID_WIDTH - MIN_TITLE_WIDTH;

  return { lanes, ...stageStatusWidths(content.rows, room) };
}

/** Dim lines with the task's node in the tone of its status; a node past the cut is not drawn. */
function laneSpans(entry: TaskEntry, width: number): Span[] {
  const lanes = cell(lanesOf(entry), width + COLUMN_GAP);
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

  const fixed = clipSpans(
    [
      ...laneSpans(entry, columns.lanes),
      span(view.task.id.padEnd(ID_WIDTH), highlighted ? 'cyan' : 'bright', { bold: true }),
      span(cell(view.task.stage, columns.stage), 'text'),
      span(cell(rowStatusLabel(entry.row), columns.status), statusTone(view)),
    ],
    width
  );

  return [...fixed, ...titleSpans(entry, { width: width - spansWidth(fixed), highlighted })];
}

/** One line of the task graph: the lanes, then id, stage, status and title of a task. The selected row is filled. */
export function taskGraphLine(request: GraphLineRequest): StyledLine {
  const { entry, columns, width, selected } = request;
  if (entry.kind === 'link') {
    return { spans: [span(truncateText(entry.lanes, columns.lanes), 'dim')] };
  }
  const spans = taskSpans(entry, request);

  return selected ? filledLine(spans, width) : { spans };
}
