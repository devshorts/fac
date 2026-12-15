import type { TaskView } from '../../engine/engine-contracts.js';
import { gateLabel, sessionLabel, sizeDetailLabel, sizeLabel, statusLabel } from '../../views/task-labels.js';
import type { DashboardRow } from '../../views/task-order.js';
import { span, spansWidth, type Span, type StyledLine } from '../text/styled-text.js';
import type { Tone } from '../text/theme.js';
import { clipSpans, labelledRow, wrapSpans } from '../text/word-wrap.js';

const WAITING_WIDTH = 18;
/** The longest size, medium, plus two spaces. */
const SIZE_WIDTH = 8;
const LABEL_WIDTH = 10;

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

function rowSpans(row: DashboardRow, waiting: string | undefined): Span[] {
  const { view } = row;
  return [
    gutter(row),
    span(view.task.id.padEnd(7), 'bright', { bold: true }),
    span(sizeLabel(view).padEnd(SIZE_WIDTH), view.task.size === undefined ? 'dim' : 'text'),
    span((row.queueStatus ?? statusLabel(view)).padEnd(22), statusTone(view)),
    span(view.task.stage.padEnd(14), 'text'),
    span(`${waiting ?? ''}  `.padEnd(WAITING_WIDTH), 'yellow', { bold: true }),
    span(view.task.title, 'text'),
    ...(row.queueMarker === undefined ? [] : [span(` (${row.queueMarker})`, 'dim')]),
  ];
}

/** One task list row cut to `width`; the title is the flexible last column. The selected row is filled cyan. */
export function taskRowLine(request: { row: DashboardRow; waiting: string | undefined; selected: boolean; width: number }): StyledLine {
  const spans = clipSpans(rowSpans(request.row, request.waiting), request.width);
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
