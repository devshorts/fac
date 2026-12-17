import type { TaskListContent } from './task-list-content.js';
import type { TaskFold, TaskListEntry } from './task-list-window.js';

import { alsoWaitsForLabel } from '../../graph/dependency-graph.js';
import { taskNodeMark } from '../../graph/task-node-mark.js';
import { TREE_GLYPHS } from '../../graph/tree-glyphs.js';
import { rowStatusLabel } from '../../views/task-order.js';
import { span, type Span, spansWidth, type StyledLine } from '../text/styled-text.js';
import { clipSpans, truncateSpans } from '../text/word-wrap.js';
import { cell, filledLine, ID_WIDTH, MIN_TITLE_WIDTH, stageStatusWidths, statusTone } from './task-list-lines.js';

const MARK_WIDTH = 1;

/** The marker with a space on each side, all three of which take a click. */
export const FOLD_MARKER_WIDTH = 3;

const FOLD_MARKERS: Readonly<Record<TaskFold['kind'], string>> = {
  none: '   ',
  expanded: ` ${TREE_GLYPHS.expanded} `,
  collapsed: ` ${TREE_GLYPHS.collapsed} `,
};

export interface TaskGraphColumns {
  /** Longest tree lines with the mark after them, at most half the width. */
  readonly tree: number;
  /** Both include the two-space gap. */
  readonly stage: number;
  readonly status: number;
}

type TaskEntry = Extract<TaskListEntry, { kind: 'task' }>;

interface GraphLineRequest {
  readonly entry: TaskEntry;
  readonly columns: TaskGraphColumns;
  readonly width: number;
  readonly selected: boolean;
  /** Linked to the selected task. */
  readonly highlighted: boolean;
}

function prefixOf(entry: TaskListEntry): string {
  return (entry.kind === 'task' ? entry.node?.prefix : undefined) ?? '';
}

/** Columns sized over every line of the graph, so they do not move while it scrolls. */
export function taskGraphColumns(content: TaskListContent, width: number): TaskGraphColumns {
  const longest = Math.max(0, ...content.entries.map(entry => prefixOf(entry).length));
  const tree = Math.min(longest + MARK_WIDTH, Math.floor(width / 2));
  const room = width - tree - FOLD_MARKER_WIDTH - ID_WIDTH - MIN_TITLE_WIDTH;

  return { tree, ...stageStatusWidths(content.rows, room) };
}

/** Text column where the fold marker starts, right after the tree. */
export function foldMarkerColumn(columns: TaskGraphColumns): number {
  return columns.tree;
}

/** Lines that do not fit lose their left part: the branch next to the task says more than the rails before it. */
function fittedPrefix(prefix: string, width: number): string {
  return prefix.length <= width ? prefix : `${TREE_GLYPHS.cut}${prefix.slice(prefix.length - width + 1)}`;
}

/** Dim lines, then the task's mark in the tone of its status, padded to the tree column. */
function treeSpans(entry: TaskEntry, columns: TaskGraphColumns): Span[] {
  const { view } = entry.row;
  const prefix = fittedPrefix(prefixOf(entry), columns.tree - MARK_WIDTH);
  const padding = ' '.repeat(columns.tree - MARK_WIDTH - prefix.length);

  return [span(prefix, 'dim'), span(taskNodeMark(view), statusTone(view)), span(padding, 'dim')].filter(
    piece => piece.text !== ''
  );
}

/** How many tasks a collapsed row hides, and a mark when one of them needs a person. */
function hiddenSpans(fold: TaskFold): Span[] {
  if (fold.kind !== 'collapsed') {
    return [];
  }

  return [span(`${fold.hiddenCount} hidden `, 'dim'), ...(fold.needsYou ? [span('! ', 'yellow', { bold: true })] : [])];
}

/** The title and the links to other tasks within `width`; the title is cut first. */
function titleSpans(entry: TaskEntry, request: { width: number; highlighted: boolean }): Span[] {
  const { node, row } = entry;
  const partOf = node?.parent === undefined ? '' : ` (part of ${node.parent})`;
  const links = [alsoWaitsForLabel(node?.alsoWaitsFor ?? []), partOf].filter(text => text !== '');
  const link = links.map(text => span(text, 'dim'));
  const title = span(row.view.task.title, request.highlighted ? 'cyan' : 'text');
  const fitted = truncateSpans([title], request.width - spansWidth(link));

  return [...fitted, ...truncateSpans(link, request.width - spansWidth(fitted))];
}

function taskSpans(entry: TaskEntry, { columns, width, highlighted }: GraphLineRequest): Span[] {
  const { view } = entry.row;
  const fold = entry.node?.fold ?? { kind: 'none' };

  const fixed = clipSpans(
    [
      ...treeSpans(entry, columns),
      span(FOLD_MARKERS[fold.kind], 'dim'),
      span(view.task.id.padEnd(ID_WIDTH), highlighted ? 'cyan' : 'bright', { bold: true }),
      span(cell(view.task.stage, columns.stage), 'text'),
      span(cell(rowStatusLabel(entry.row), columns.status), statusTone(view)),
      ...hiddenSpans(fold),
    ],
    width
  );

  return [...fixed, ...titleSpans(entry, { width: width - spansWidth(fixed), highlighted })];
}

/** One line of the task graph: the tree lines and the mark, then fold marker, id, stage, status and title of a task. The selected row is filled. */
export function taskGraphLine(request: GraphLineRequest): StyledLine {
  const { entry, width, selected } = request;
  const spans = taskSpans(entry, request);

  return selected ? filledLine(spans, width) : { spans };
}
