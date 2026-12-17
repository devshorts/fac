import type { TaskView } from '../../engine/engine-contracts.js';
import type { Tone } from '../text/theme.js';

import { TERMINAL_STATUSES } from '../../tasks/task-state.js';
import { questionCountLabel, sizeLabel } from '../../views/task-labels.js';
import { type DashboardRow, rowStatusLabel } from '../../views/task-order.js';
import { span, type Span, spansWidth, type StyledLine } from '../text/styled-text.js';
import { clipSpans, truncateSpans, truncateText } from '../text/word-wrap.js';

/** The longest size, medium, plus two spaces. */
const SIZE_WIDTH = 8;
export const ID_WIDTH = 7;
const GUTTER_WIDTH = 3;
export const COLUMN_GAP = 2;
/** Longest status, stage or waiting text shown before it is cut with an ellipsis. */
const COLUMN_TEXT_CAP = 16;
/**
 * Narrowest a status, stage or waiting column shrinks to: three characters, the ellipsis and the gap. A question
 * count keeps its full width.
 */
const MIN_COLUMN_WIDTH = 8;
export const MIN_TITLE_WIDTH = 20;

/** A task list row and its waiting text, built by `taskRowEntries`. */
export interface TaskRowEntry {
  readonly row: DashboardRow;
  /** The row's question count when it has one; undefined leaves the column blank. */
  readonly waiting: string | undefined;
}

/** Widths of the columns before the title, each including its two-space gap; waiting is 0 when no row waits. */
export interface TaskRowColumns {
  /** SIZE_WIDTH, or 0 while the column is hidden. */
  readonly size: number;
  readonly status: number;
  readonly stage: number;
  readonly waiting: number;
}

type SizedColumn = Exclude<keyof TaskRowColumns, 'size'>;
type SizedWidths = Readonly<Record<SizedColumn, number>>;

/** The rows with their waiting text: the question count, or `waitingFor` for a row without one. */
export function taskRowEntries(
  rows: readonly DashboardRow[],
  waitingFor: (view: TaskView) => string | undefined
): TaskRowEntry[] {
  return rows.map(row => ({ row, waiting: questionCountLabel(row.view) ?? waitingFor(row.view) }));
}

function fittedWidth(texts: readonly string[]): number {
  const longest = Math.max(0, ...texts.map(text => text.length));

  return longest === 0 ? 0 : Math.min(longest, COLUMN_TEXT_CAP) + COLUMN_GAP;
}

function totalWidth(columns: SizedWidths): number {
  return columns.status + columns.stage + columns.waiting;
}

/** The narrowest each column may get; one that fits less than its minimum stays as it is. */
function narrowestWidths(fitted: SizedWidths, countWidth: number): SizedWidths {
  return {
    status: Math.min(fitted.status, MIN_COLUMN_WIDTH),
    stage: Math.min(fitted.stage, MIN_COLUMN_WIDTH),
    waiting: Math.min(fitted.waiting, Math.max(MIN_COLUMN_WIDTH, countWidth)),
  };
}

function widestShrinkable(columns: SizedWidths, narrowest: SizedWidths): SizedColumn | undefined {
  const shrinkable = (Object.keys(columns) as SizedColumn[]).filter(key => columns[key] > narrowest[key]);

  return shrinkable.reduce<SizedColumn | undefined>(
    (widest, key) => (widest === undefined || columns[key] > columns[widest] ? key : widest),
    undefined
  );
}

function shrinkToRoom(fitted: SizedWidths, narrowest: SizedWidths, room: number): SizedWidths {
  const shrunk = { ...fitted };
  let widest = widestShrinkable(shrunk, narrowest);
  while (totalWidth(shrunk) > room && widest !== undefined) {
    shrunk[widest] -= 1;
    widest = widestShrinkable(shrunk, narrowest);
  }

  return shrunk;
}

function fittedStageStatus(rows: readonly DashboardRow[]): Pick<SizedWidths, 'stage' | 'status'> {
  return {
    status: fittedWidth(rows.map(rowStatusLabel)),
    stage: fittedWidth(rows.map(row => row.view.task.stage)),
  };
}

/** Widths of the stage and status columns, sized as `taskRowColumns` does, when no other column shares `room`. */
export function stageStatusWidths(
  rows: readonly DashboardRow[],
  room: number
): Pick<TaskRowColumns, 'stage' | 'status'> {
  const fitted: SizedWidths = { ...fittedStageStatus(rows), waiting: 0 };
  const { stage, status } = shrinkToRoom(fitted, narrowestWidths(fitted, 0), room);

  return { stage, status };
}

/**
 * Column widths shared by every row of the list: status, stage and waiting fit their longest text (capped at 16),
 * then the widest shrinks a column at a time until the title gets 20 columns or every column is at its minimum.
 * While a row shows a question count, the size column hides when those minimums leave the title fewer than 20 columns.
 */
export function taskRowColumns(entries: readonly TaskRowEntry[], width: number): TaskRowColumns {
  const fitted: SizedWidths = {
    ...fittedStageStatus(entries.map(({ row }) => row)),
    waiting: fittedWidth(entries.flatMap(({ waiting }) => (waiting === undefined ? [] : [waiting]))),
  };

  const countWidth = fittedWidth(entries.flatMap(({ row }) => questionCountLabel(row.view) ?? []));
  const narrowest = narrowestWidths(fitted, countWidth);
  const room = width - GUTTER_WIDTH - ID_WIDTH - MIN_TITLE_WIDTH;
  const size = countWidth > 0 && totalWidth(narrowest) > room - SIZE_WIDTH ? 0 : SIZE_WIDTH;

  return { size, ...shrinkToRoom(fitted, narrowest, room - size) };
}

/** `text` padded to `width` columns, cut with an ellipsis so the two-space gap survives. */
export function cell(text: string, width: number): string {
  if (width === 0) {
    return '';
  }

  return truncateText(text, width - COLUMN_GAP).padEnd(width);
}

export function statusTone(view: TaskView): Tone {
  if (view.needsYou) {
    return 'yellow';
  }
  if (view.task.status === 'running') {
    return 'green';
  }

  return TERMINAL_STATUSES.has(view.task.status) ? 'dim' : 'text';
}

/** Three columns: the queue place right-aligned in two, or the needs-you marker. */
function gutter(row: DashboardRow): Span {
  if (row.queuePosition !== undefined) {
    return span(`${String(row.queuePosition).padStart(2)} `, 'dim');
  }

  return span(row.view.needsYou ? '!  ' : '   ', 'yellow', { bold: true });
}

function columnSpans(entry: TaskRowEntry, columns: TaskRowColumns): Span[] {
  const { row, waiting } = entry;
  const { view } = row;

  return [
    gutter(row),
    span(view.task.id.padEnd(ID_WIDTH), 'bright', { bold: true }),
    ...(columns.size === 0
      ? []
      : [span(sizeLabel(view).padEnd(columns.size), view.task.size === undefined ? 'dim' : 'text')]),
    span(cell(rowStatusLabel(row), columns.status), statusTone(view)),
    span(cell(view.task.stage, columns.stage), 'text'),
    ...(columns.waiting === 0 ? [] : [span(cell(waiting ?? '', columns.waiting), 'yellow', { bold: true })]),
  ];
}

function titleSpans(row: DashboardRow): Span[] {
  return [
    span(row.view.task.title, 'text'),
    ...(row.queueMarker === undefined ? [] : [span(` (${row.queueMarker})`, 'dim')]),
  ];
}

/** The row's spans within `width`: the sized columns, then the title in what is left, ending in an ellipsis when cut. */
function rowSpans(entry: TaskRowEntry, request: { columns: TaskRowColumns; width: number }): Span[] {
  const columns = clipSpans(columnSpans(entry, request.columns), request.width);

  return [...columns, ...truncateSpans(titleSpans(entry.row), request.width - spansWidth(columns))];
}

/** The selected row: filled cyan over the full `width`. */
export function filledLine(spans: readonly Span[], width: number): StyledLine {
  const filled = [...spans, span(' '.repeat(Math.max(width - spansWidth(spans), 0)), 'ink')];

  return { spans: filled.map(piece => ({ ...piece, tone: 'ink', background: 'cyan' })) };
}

/**
 * One task list row within `width`, its columns sized by `taskRowColumns` over every row of the list; the title is
 * the flexible last column. The selected row is filled cyan.
 */
export function taskRowLine(
  request: TaskRowEntry & { selected: boolean; width: number; columns: TaskRowColumns }
): StyledLine {
  const spans = rowSpans(request, { columns: request.columns, width: request.width });

  return request.selected ? filledLine(spans, request.width) : { spans };
}
