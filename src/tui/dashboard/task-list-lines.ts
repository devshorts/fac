import type { TaskView } from '../../engine/engine-contracts.js';
import { gateLabel, sessionLabel, sizeDetailLabel, sizeLabel, statusLabel } from '../../views/task-labels.js';
import type { DashboardRow } from '../../views/task-order.js';
import { span, spansWidth, type Span, type StyledLine } from '../text/styled-text.js';
import type { Tone } from '../text/theme.js';
import { clipSpans, labelledRow, truncateSpans, truncateText, wrapSpans } from '../text/word-wrap.js';

/** The longest size, medium, plus two spaces. */
const SIZE_WIDTH = 8;
const ID_WIDTH = 7;
const GUTTER_WIDTH = 3;
const LABEL_WIDTH = 10;
const COLUMN_GAP = 2;
/** Longest status, stage or waiting text shown before it is cut with an ellipsis. */
const COLUMN_TEXT_CAP = 16;
/** Narrowest a status, stage or waiting column shrinks to: three characters, the ellipsis and the gap. */
const MIN_COLUMN_WIDTH = 8;
const MIN_TITLE_WIDTH = 20;

/** A task list row and the text its waiting column shows; undefined leaves the column blank. */
export interface TaskRowEntry {
  readonly row: DashboardRow;
  readonly waiting: string | undefined;
}

/** Widths of the sized columns, each including its two-space gap; waiting is 0 when no row waits. */
export interface TaskRowColumns {
  readonly status: number;
  readonly stage: number;
  readonly waiting: number;
}

type SizedColumn = keyof TaskRowColumns;

function statusText(row: DashboardRow): string {
  return row.queueStatus ?? statusLabel(row.view);
}

function fittedWidth(texts: readonly string[]): number {
  const longest = Math.max(0, ...texts.map((text) => text.length));
  return longest === 0 ? 0 : Math.min(longest, COLUMN_TEXT_CAP) + COLUMN_GAP;
}

function widestShrinkable(columns: Record<SizedColumn, number>): SizedColumn | undefined {
  const shrinkable = (Object.keys(columns) as SizedColumn[]).filter((key) => columns[key] > MIN_COLUMN_WIDTH);
  return shrinkable.reduce<SizedColumn | undefined>((widest, key) => (widest === undefined || columns[key] > columns[widest] ? key : widest), undefined);
}

function shrinkToRoom(columns: Record<SizedColumn, number>, room: number): TaskRowColumns {
  const shrunk = { ...columns };
  let widest = widestShrinkable(shrunk);
  while (shrunk.status + shrunk.stage + shrunk.waiting > room && widest !== undefined) {
    shrunk[widest] -= 1;
    widest = widestShrinkable(shrunk);
  }
  return shrunk;
}

/**
 * Column widths shared by every row of the list: status, stage and waiting fit their longest text (capped at 16),
 * then the widest shrinks a column at a time until the title gets 20 columns or every column is at its minimum.
 */
export function taskRowColumns(entries: readonly TaskRowEntry[], width: number): TaskRowColumns {
  const columns: Record<SizedColumn, number> = {
    status: fittedWidth(entries.map(({ row }) => statusText(row))),
    stage: fittedWidth(entries.map(({ row }) => row.view.task.stage)),
    waiting: fittedWidth(entries.flatMap(({ waiting }) => (waiting === undefined ? [] : [waiting]))),
  };
  return shrinkToRoom(columns, width - GUTTER_WIDTH - ID_WIDTH - SIZE_WIDTH - MIN_TITLE_WIDTH);
}

/** `text` padded to `width` columns, cut with an ellipsis so the two-space gap survives. */
function cell(text: string, width: number): string {
  if (width === 0) return '';
  return truncateText(text, width - COLUMN_GAP).padEnd(width);
}

function statusTone(view: TaskView): Tone {
  if (view.needsYou) return 'yellow';
  if (view.task.status === 'running') return 'green';
  return view.task.status === 'done' ? 'dim' : 'text';
}

/** Three columns: the queue place right-aligned in two, or the needs-you marker. */
function gutter(row: DashboardRow): Span {
  if (row.queuePosition !== undefined) return span(`${String(row.queuePosition).padStart(2)} `, 'dim');
  return span(row.view.needsYou ? '!  ' : '   ', 'yellow', { bold: true });
}

function columnSpans(entry: TaskRowEntry, columns: TaskRowColumns): Span[] {
  const { row, waiting } = entry;
  const { view } = row;
  return [
    gutter(row),
    span(view.task.id.padEnd(ID_WIDTH), 'bright', { bold: true }),
    span(sizeLabel(view).padEnd(SIZE_WIDTH), view.task.size === undefined ? 'dim' : 'text'),
    span(cell(statusText(row), columns.status), statusTone(view)),
    span(cell(view.task.stage, columns.stage), 'text'),
    ...(columns.waiting === 0 ? [] : [span(cell(waiting ?? '', columns.waiting), 'yellow', { bold: true })]),
  ];
}

function titleSpans(row: DashboardRow): Span[] {
  return [span(row.view.task.title, 'text'), ...(row.queueMarker === undefined ? [] : [span(` (${row.queueMarker})`, 'dim')])];
}

/** The row's spans within `width`: the sized columns, then the title in what is left, ending in an ellipsis when cut. */
function rowSpans(entry: TaskRowEntry, request: { columns: TaskRowColumns; width: number }): Span[] {
  const columns = clipSpans(columnSpans(entry, request.columns), request.width);
  return [...columns, ...truncateSpans(titleSpans(entry.row), request.width - spansWidth(columns))];
}

/**
 * One task list row within `width`, its columns sized by `taskRowColumns` over every row of the list; the title is
 * the flexible last column. The selected row is filled cyan.
 */
export function taskRowLine(request: TaskRowEntry & { selected: boolean; width: number; columns: TaskRowColumns }): StyledLine {
  const spans = rowSpans(request, { columns: request.columns, width: request.width });
  if (!request.selected) return { spans };
  const filled = [...spans, span(' '.repeat(Math.max(request.width - spansWidth(spans), 0)), 'ink')];
  return { spans: filled.map((piece) => ({ ...piece, tone: 'ink', background: 'cyan' })) };
}

function field(label: string, value: string, width: number): StyledLine[] {
  return labelledRow(label, [span(value, 'text')], { labelWidth: LABEL_WIDTH, width });
}

function filesValue(files: readonly string[], nextFile: string | undefined): string {
  if (files.length === 0) return '-';
  return files.map((file) => (file === nextFile ? `[${file}]` : file)).join('  ');
}

export interface TaskDetailRequest {
  readonly view: TaskView;
  readonly waiting: string | undefined;
  readonly resumeCommand: string | undefined;
  readonly files: readonly string[];
  readonly nextFile: string | undefined;
  readonly width: number;
}

/** The dashboard detail pane: every field wrapped at `width` under a 10-column label column. */
export function taskDetailLines(request: TaskDetailRequest): StyledLine[] {
  const { view, width } = request;
  const { task } = view;
  const waiting = request.waiting === undefined ? [] : wrapSpans([span(`Waiting on you: ${request.waiting}`, 'yellow', { bold: true })], { width, indent: 0 });
  return [
    ...waiting,
    ...wrapSpans([span(`${task.id}  ${task.title}`, 'bright', { bold: true })], { width, indent: 0 }),
    ...field('stage', task.stage, width),
    ...field('size', sizeDetailLabel(view), width),
    ...field('status', `${statusLabel(view)}${view.driverAlive ? ' (driver running)' : ''}`, width),
    ...field('gate', gateLabel(view), width),
    ...(task.note === undefined ? [] : field('note', task.note, width)),
    ...field('branch', task.branch, width),
    ...field('worktree', task.worktree, width),
    ...field('session', sessionLabel(task) ?? '-', width),
    ...field('resume', request.resumeCommand ?? '-', width),
    ...field('files', filesValue(request.files, request.nextFile), width),
  ];
}
