import type { DiffFileStatus, DiffLine, DiffLineKind } from '../../git/unified-diff.js';
import { changeSummaryLabel, type ChangedFile, type ChangedHunk, type ChangeSet } from '../../views/changed-files.js';
import { listWindowStart } from '../screen-layout.js';
import { span, spansWidth, type Span, type StyledLine } from '../text/styled-text.js';
import { terminalText } from '../text/terminal-text.js';
import type { Tone } from '../text/theme.js';
import { clipSpans, truncateStart } from '../text/word-wrap.js';
import { CHANGE_LINE_CAP } from './task-view-state.js';

export interface DiffLinesRequest {
  readonly width: number;
  /** Diff rows drawn, hunk headers included. */
  readonly limit: number;
  readonly selectedHunk: number;
}

export interface DiffLinesResult {
  /** The diff rows, then a row that says how to see more when the limit cut the diff. */
  readonly lines: readonly StyledLine[];
  /** First row of each shown hunk. */
  readonly hunkRows: readonly number[];
  /** Diff rows drawn. */
  readonly shown: number;
  /** Diff rows of the whole file. */
  readonly total: number;
}

const MARKERS: Readonly<Record<DiffLineKind, string>> = { add: '+', del: '-', context: ' ' };
const LINE_TONES: Readonly<Record<DiffLineKind, Tone>> = { add: 'green', del: 'red', context: 'text' };
const UNCOMMITTED_TAG = '  * uncommitted';

/** Digits of the largest line number, so the number columns hold still through the whole file. */
function numberWidth(file: ChangedFile): number {
  const ends = file.hunks.flatMap((hunk) => [hunk.oldStart + hunk.oldLines, hunk.newStart + hunk.newLines]);
  return String(Math.max(...ends) - 1).length;
}

function selectionSpan(selected: boolean): Span {
  return selected ? span('|', 'cyan') : span(' ', 'text');
}

function headerLine(hunk: ChangedHunk, request: { selected: boolean; digits: number; width: number }): StyledLine {
  const { selected, digits, width } = request;
  const gutter = [selectionSpan(selected), span(' '.repeat(digits * 2 + 4), 'dim')];
  const tag = hunk.commit === 'uncommitted' ? [span(UNCOMMITTED_TAG, 'yellow')] : [];
  const header = clipSpans([span(terminalText(hunk.header), 'hunk')], width - spansWidth(gutter) - spansWidth(tag));
  return { spans: clipSpans([...gutter, ...header, ...tag], width) };
}

function codeLine(line: DiffLine, request: { selected: boolean; digits: number; width: number }): StyledLine {
  const { selected, digits, width } = request;
  const oldLine = String(line.oldLine ?? '').padStart(digits);
  const newLine = String(line.newLine ?? '').padStart(digits);
  const code = `${MARKERS[line.kind]}${terminalText(line.text)}`;
  const spans = [selectionSpan(selected), span(` ${oldLine}  ${newLine} `, 'dim'), span(code, LINE_TONES[line.kind])];
  return { spans: clipSpans(spans, width) };
}

/** First row of every hunk of the file, the limit aside. */
function allHunkRows(file: ChangedFile): number[] {
  const rows: number[] = [];
  let row = 0;
  for (const hunk of file.hunks) {
    rows.push(row);
    row += hunk.lines.length + 1;
  }
  return rows;
}

/** First row of each hunk that shows within `limit` rows. */
export function shownHunkRows(file: ChangedFile, limit: number): number[] {
  return allHunkRows(file).filter((row) => row < limit);
}

/** Diff rows of the whole file, hunk headers included. */
export function diffRowCount(file: ChangedFile): number {
  return file.hunks.reduce((sum, hunk) => sum + hunk.lines.length + 1, 0);
}

function moreLine(shown: number, total: number): StyledLine {
  const next = Math.min(total - shown, CHANGE_LINE_CAP);
  return { spans: [span(`Showing ${shown} of ${total} lines. `, 'text'), span('e', 'cyan'), span(` shows ${next} more.`, 'text')] };
}

/** The file's hunks with line numbers on both sides, the selected hunk marked by a bar. Long lines are clipped. */
export function diffLines(file: ChangedFile, { width, limit, selectedHunk }: DiffLinesRequest): DiffLinesResult {
  const digits = file.hunks.length === 0 ? 0 : numberWidth(file);
  const hunkRows = shownHunkRows(file, limit);
  const rows = hunkRows.flatMap((first, index) => {
    const hunk = file.hunks[index]!;
    const style = { selected: index === selectedHunk, digits, width };
    const code = hunk.lines.slice(0, limit - first - 1);
    return [headerLine(hunk, style), ...code.map((line) => codeLine(line, style))];
  });
  const total = diffRowCount(file);
  const more = rows.length < total ? [{ spans: clipSpans(moreLine(rows.length, total).spans, width) }] : [];
  return { lines: [...rows, ...more], hunkRows, shown: rows.length, total };
}

const STATUS_MARKS: Readonly<Record<DiffFileStatus, { readonly letter: string; readonly tone: Tone }>> = {
  added: { letter: 'A', tone: 'green' },
  modified: { letter: 'M', tone: 'text' },
  deleted: { letter: 'D', tone: 'red' },
  renamed: { letter: 'R', tone: 'magenta' },
};
/** The selection, uncommitted and status columns, two columns each. */
const ROW_MARK_COLUMNS = 6;
const BINARY_COUNT = 'bin';

interface CountColumns {
  readonly additions: number;
  readonly deletions: number;
  readonly total: number;
}

function countColumns(files: readonly ChangedFile[]): CountColumns {
  const widest = (counts: readonly number[]) => Math.max(...counts.map((count) => `+${count}`.length), 0);
  const additions = widest(files.map((file) => file.additions));
  const deletions = widest(files.map((file) => file.deletions));
  return { additions, deletions, total: Math.max(additions + 1 + deletions, BINARY_COUNT.length) };
}

function countSpans(file: ChangedFile, columns: CountColumns): Span[] {
  if (file.binary) return [span(BINARY_COUNT.padStart(columns.total), 'dim')];
  return [
    span(`+${file.additions}`.padStart(columns.total - columns.deletions - 1), 'green'),
    span(` ${`-${file.deletions}`.padStart(columns.deletions)}`, 'red'),
  ];
}

function pathLabel(file: ChangedFile, width: number): string {
  const path = terminalText(file.path);
  const renamed = file.oldPath === undefined ? path : `${terminalText(file.oldPath)} -> ${path}`;
  return truncateStart(renamed.length <= width ? renamed : path, width);
}

function fileRow(file: ChangedFile, request: { columns: CountColumns; width: number; selected: boolean; focused: boolean }): StyledLine {
  const { columns, width, selected, focused } = request;
  const status = STATUS_MARKS[file.status];
  const pathWidth = Math.max(width - ROW_MARK_COLUMNS - columns.total - 1, 0);
  const spans = [
    span(selected ? '> ' : '  ', 'text'),
    span(file.commit === 'committed' ? '  ' : '* ', 'yellow'),
    span(`${status.letter} `, status.tone),
    span(`${pathLabel(file, pathWidth).padEnd(pathWidth)} `, 'text'),
    ...countSpans(file, columns),
  ];
  const clipped = clipSpans(spans, width);
  if (!selected) return { spans: clipped };
  const text = clipped.map((piece) => piece.text).join('');
  return { spans: [focused ? span(text, 'ink', { background: 'cyan', bold: true }) : span(text, 'cyan', { bold: true })] };
}

/** The visible rows of the changed-file list, scrolled so the selected file shows. */
export function changeListLines(
  files: readonly ChangedFile[],
  request: { selected: number; focused: boolean; width: number; rows: number },
): StyledLine[] {
  const { selected, focused, width, rows } = request;
  const columns = countColumns(files);
  const start = listWindowStart(selected, files.length, rows);
  return files.slice(start, start + rows).map((file, index) => fileRow(file, { columns, width, focused, selected: start + index === selected }));
}

function summaryTone(part: string): Tone {
  if (part.startsWith(' +')) return 'green';
  if (part.startsWith(' -')) return 'red';
  return part.startsWith(',') ? 'yellow' : 'text';
}

/** changeSummaryLabel with the counts and the uncommitted part coloured. */
export function changeSummaryLine(set: ChangeSet, width: number): StyledLine {
  const parts = changeSummaryLabel(set).split(/(?= [+-]\d|, )/);
  return { spans: clipSpans(parts.map((part) => span(part, summaryTone(part))), width) };
}
