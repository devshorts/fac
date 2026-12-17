import type { ChangedFile, ChangedHunk } from '../../../git/change-set.js';
import type { DiffLine, DiffLineKind } from '../../../git/unified-diff.js';
import type { Tone } from '../../text/theme.js';

import { span, type Span, spansWidth, type StyledLine } from '../../text/styled-text.js';
import { terminalText } from '../../text/terminal-text.js';
import { clipSpans } from '../../text/word-wrap.js';
import { CHANGE_LINE_CAP } from '../task-view-state.js';

export interface DiffLinesRequest {
  readonly width: number;
  /** Diff rows drawn, hunk headers included. */
  readonly limit: number;
  readonly selectedHunk: number;
  /** The key the show-more row names; undefined when none is bound. */
  readonly moreKey: string | undefined;
}

export interface DiffLinesResult {
  /** The diff rows, then a row that says the limit cut the diff, if it did. */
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
  const ends = file.hunks.flatMap(hunk => [hunk.oldStart + hunk.oldLines, hunk.newStart + hunk.newLines]);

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
  return allHunkRows(file).filter(row => row < limit);
}

/** `limit`, raised in steps of CHANGE_LINE_CAP until the hunk's header row shows. */
export function limitShowingHunk(file: ChangedFile, hunk: number, limit: number): number {
  const header = allHunkRows(file)[hunk] ?? 0;
  const missing = Math.max(header + 1 - limit, 0);

  return limit + Math.ceil(missing / CHANGE_LINE_CAP) * CHANGE_LINE_CAP;
}

/** Diff rows of the whole file, hunk headers included. */
export function diffRowCount(file: ChangedFile): number {
  return file.hunks.reduce((sum, hunk) => sum + hunk.lines.length + 1, 0);
}

function moreSpans(shown: number, total: number, moreKey: string | undefined): Span[] {
  const cut = `Showing ${shown} of ${total} lines.`;
  if (moreKey === undefined) {
    return [span(cut, 'text')];
  }
  const next = Math.min(total - shown, CHANGE_LINE_CAP);

  return [span(`${cut} `, 'text'), span(moreKey, 'cyan'), span(` shows ${next} more.`, 'text')];
}

/** The file's hunks with line numbers on both sides, the selected hunk marked by a bar. Long lines are clipped. */
export function diffLines(
  file: ChangedFile,
  { width, limit, selectedHunk, moreKey }: DiffLinesRequest
): DiffLinesResult {
  const digits = file.hunks.length === 0 ? 0 : numberWidth(file);
  const hunkRows = shownHunkRows(file, limit);

  const rows = hunkRows.flatMap((first, index) => {
    const hunk = file.hunks[index];
    if (hunk === undefined) {
      return [];
    }
    const style = { selected: index === selectedHunk, digits, width };
    const code = hunk.lines.slice(0, limit - first - 1);

    return [headerLine(hunk, style), ...code.map(line => codeLine(line, style))];
  });

  const total = diffRowCount(file);
  const more = rows.length < total ? [{ spans: clipSpans(moreSpans(rows.length, total, moreKey), width) }] : [];

  return { lines: [...rows, ...more], hunkRows, shown: rows.length, total };
}
