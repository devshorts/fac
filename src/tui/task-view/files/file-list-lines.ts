import type { ChangedFile, ChangeSet } from '../../../git/change-set.js';
import type { DiffFileStatus } from '../../../git/unified-diff.js';
import type { Tone } from '../../text/theme.js';

import { changeSummaryParts } from '../../../views/changed-files.js';
import { listWindowStart } from '../../screen-layout.js';
import { span, type Span, type StyledLine } from '../../text/styled-text.js';
import { terminalText } from '../../text/terminal-text.js';
import { clipSpans, truncateStart } from '../../text/word-wrap.js';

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
  const widest = (counts: readonly number[]) => Math.max(...counts.map(count => `+${count}`.length), 0);
  const additions = widest(files.map(file => file.additions));
  const deletions = widest(files.map(file => file.deletions));

  return { additions, deletions, total: Math.max(additions + 1 + deletions, BINARY_COUNT.length) };
}

function countSpans(file: ChangedFile, columns: CountColumns): Span[] {
  if (file.binary) {
    return [span(BINARY_COUNT.padStart(columns.total), 'dim')];
  }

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

function fileRow(
  file: ChangedFile,
  request: { columns: CountColumns; width: number; selected: boolean; focused: boolean }
): StyledLine {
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
  if (!selected) {
    return { spans: clipped };
  }
  const text = clipped.map(piece => piece.text).join('');

  return {
    spans: [focused ? span(text, 'ink', { background: 'cyan', bold: true }) : span(text, 'cyan', { bold: true })],
  };
}

/** The visible rows of the changed-file list, scrolled so the selected file shows. */
export function changeListLines(
  files: readonly ChangedFile[],
  request: { selected: number; focused: boolean; width: number; rows: number }
): StyledLine[] {
  const { selected, focused, width, rows } = request;
  const columns = countColumns(files);
  const start = listWindowStart(selected, files.length, rows);

  return files
    .slice(start, start + rows)
    .map((file, index) => fileRow(file, { columns, width, focused, selected: start + index === selected }));
}

/** "4 files +12 -3, 2 uncommitted" with the counts and the uncommitted part coloured. */
export function changeSummaryLine(set: ChangeSet, width: number): StyledLine {
  const { files, lines, uncommitted } = changeSummaryParts(set);

  const spans = [
    span(files, 'text'),
    ...(lines === undefined ? [] : [span(` ${lines.insertions}`, 'green'), span(` ${lines.deletions}`, 'red')]),
    ...(uncommitted === undefined ? [] : [span(`, ${uncommitted}`, 'yellow')]),
  ];

  return { spans: clipSpans(spans, width) };
}
