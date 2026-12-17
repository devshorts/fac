import type { ChangedFile, ChangeSet } from '../../../git/change-set.js';
import type { DiffFileStatus } from '../../../git/unified-diff.js';
import type { Tone } from '../../text/theme.js';

import { changeSummaryParts } from '../../../views/changed-files.js';
import { displayWidth, padToWidth } from '../../text/display-width.js';
import { span, type Span, type StyledLine } from '../../text/styled-text.js';
import { terminalText } from '../../text/terminal-text.js';
import { clipSpans, truncateStart } from '../../text/word-wrap.js';
import { changeTreeWindow } from './change-tree.js';

const STATUS_MARKS: Readonly<Record<DiffFileStatus, { readonly letter: string; readonly tone: Tone }>> = {
  added: { letter: 'A', tone: 'green' },
  modified: { letter: 'M', tone: 'text' },
  deleted: { letter: 'D', tone: 'red' },
  renamed: { letter: 'R', tone: 'magenta' },
};

/** The selection, uncommitted and status columns, two columns each. */
const ROW_MARK_COLUMNS = 6;
const INDENT_COLUMNS = 2;
const MIN_NAME_COLUMNS = 8;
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

/** Columns a row's label is moved right. A deep label keeps MIN_NAME_COLUMNS of the name column. */
function indentColumns(depth: number, nameWidth: number): number {
  return Math.min(depth * INDENT_COLUMNS, Math.max(nameWidth - MIN_NAME_COLUMNS, 0));
}

/** The file's name below its directory row. A rename names the old path too when it fits. */
function nameLabel(file: ChangedFile, width: number): string {
  const directory = file.path.slice(0, file.path.lastIndexOf('/') + 1);
  const name = terminalText(file.path.slice(directory.length));
  if (file.oldPath === undefined) {
    return truncateStart(name, width);
  }
  const old = file.oldPath.startsWith(directory) ? file.oldPath.slice(directory.length) : file.oldPath;
  const renamed = `${terminalText(old)} -> ${name}`;

  return truncateStart(displayWidth(renamed) <= width ? renamed : name, width);
}

function directoryRow(label: string, indent: number, width: number): StyledLine {
  const start = ROW_MARK_COLUMNS + indent;
  const text = `${' '.repeat(start)}${truncateStart(terminalText(label), width - start)}`;

  return { spans: clipSpans([span(text, 'dim')], width) };
}

function fileRow(
  file: ChangedFile,
  request: {
    columns: CountColumns;
    nameWidth: number;
    indent: number;
    width: number;
    selected: boolean;
    focused: boolean;
  }
): StyledLine {
  const { columns, nameWidth, indent, width, selected, focused } = request;
  const status = STATUS_MARKS[file.status];
  const name = `${' '.repeat(indent)}${nameLabel(file, nameWidth - indent)}`;

  const spans = [
    span(selected ? '> ' : '  ', 'text'),
    span(file.commit === 'committed' ? '  ' : '* ', 'yellow'),
    span(`${status.letter} `, status.tone),
    span(`${padToWidth(name, nameWidth)} `, 'text'),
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

/** The visible rows of the changed-file tree, scrolled so the selected file shows. */
export function changeListLines(
  files: readonly ChangedFile[],
  request: { selected: number; focused: boolean; width: number; rows: number }
): StyledLine[] {
  const { selected, focused, width, rows } = request;
  const columns = countColumns(files);
  const nameWidth = Math.max(width - ROW_MARK_COLUMNS - columns.total - 1, 0);

  return changeTreeWindow(files, selected, rows).map(row => {
    const indent = indentColumns(row.depth, nameWidth);

    return row.kind === 'directory'
      ? directoryRow(row.label, indent, width)
      : fileRow(row.file, { columns, nameWidth, indent, width, focused, selected: row.index === selected });
  });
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
