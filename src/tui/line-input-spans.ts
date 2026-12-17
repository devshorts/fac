import { cursorOffset, isVimLine, type LineEditorState, MODE_COLUMNS, modeIndicator } from './line-editor.js';
import { span, type Span, spansWidth, type StyledLine } from './text/styled-text.js';
import { terminalText } from './text/terminal-text.js';
import { wrapLine } from './text/word-wrap.js';

/** The draft, with how its rows show it. */
export type LineInputLinesRequest = LineEditorState & {
  /** Shown dim when the text is empty; cut to one row. */
  readonly placeholder: string;
  /** Draws the cyan cursor cell and the mode of a vim line. */
  readonly focused: boolean;
  /** Columns of a row, the `> ` mark included. */
  readonly width: number;
  /** Rows shown at most, >= 1. */
  readonly rows: number;
};

interface WrappedRow {
  readonly text: string;
  /** Index of the line of the draft it is part of. */
  readonly line: number;
  /** Offset of its text in that line, as drawn. */
  readonly start: number;
}

interface CursorPlace {
  readonly row: number;
  /** Offset into the text of the row. */
  readonly column: number;
}

const MARK = '> ';
/** In place of MARK while earlier rows of the text are hidden. */
const HIDDEN_ROWS_MARK = '^ ';
const CURSOR_COLUMNS = 1;
const LINE_BREAK = /\r\n|\r|\n/;

/**
 * Columns a row of text can use: the mark, the cursor and the mode of a vim line keep theirs, so focus never changes the
 * wrap.
 */
function textColumns(draft: LineEditorState, width: number): number {
  return Math.max(width - MARK.length - CURSOR_COLUMNS - (isVimLine(draft) ? MODE_COLUMNS : 0), 0);
}

function wrappedRows(draft: LineEditorState, width: number): WrappedRow[] {
  const columns = textColumns(draft, width);

  return draft.text.split(LINE_BREAK).flatMap((text, line) => {
    const drawn = terminalText(text);

    return wrapLine(drawn, columns).map(({ start, end }) => ({ text: drawn.slice(start, end), line, start }));
  });
}

/** Wrapped rows of the whole text, >= 1. The same with and without focus. */
export function lineInputRowCount(draft: LineEditorState, width: number): number {
  return wrappedRows(draft, width).length;
}

/** Where the cursor is drawn; on the space a row breaks at, that is the cell after the row. */
function cursorPlace(draft: LineEditorState, rows: readonly WrappedRow[]): CursorPlace {
  const linesBefore = draft.text.slice(0, cursorOffset(draft)).split(LINE_BREAK);
  const line = linesBefore.length - 1;
  const offset = terminalText(linesBefore[line] ?? '').length;
  const row = rows.findLastIndex(candidate => candidate.line === line && candidate.start <= offset);

  return { row, column: offset - (rows[row]?.start ?? 0) };
}

function cursorCell(text: string): Span {
  return span(text, 'ink', { background: 'cyan' });
}

/** A row of text; `cursor` is the cursor's column when it is on this row. */
function rowSpans(text: string, cursor: number | undefined): Span[] {
  if (cursor === undefined) {
    return [span(text, 'text')];
  }
  const under = String.fromCodePoint(text.codePointAt(cursor) ?? 0x20);
  const after = text.slice(cursor + under.length);

  return [span(text.slice(0, cursor), 'text'), cursorCell(under), ...(after.length === 0 ? [] : [span(after, 'text')])];
}

function placeholderLine({ placeholder, focused, width, ...draft }: LineInputLinesRequest): StyledLine {
  const columns = textColumns(focused ? draft : { text: '' }, width);

  return {
    spans: [span(MARK, 'cyan'), ...(focused ? [cursorCell(' ')] : []), span(placeholder.slice(0, columns), 'dim')],
  };
}

/** The last rows that fit, or the rows from the cursor's when it is above them. */
function textLines({ focused, width, rows, ...draft }: LineInputLinesRequest): StyledLine[] {
  const wrapped = wrappedRows(draft, width);
  const cursor = focused ? cursorPlace(draft, wrapped) : undefined;
  const lastStart = Math.max(wrapped.length - rows, 0);
  const start = Math.min(lastStart, cursor?.row ?? lastStart);
  const mark = span(start > 0 ? HIDDEN_ROWS_MARK : MARK, 'cyan');
  const indent = span(' '.repeat(MARK.length), 'text');

  return wrapped.slice(start, start + rows).map(({ text }, index) => ({
    spans: [index === 0 ? mark : indent, ...rowSpans(text, cursor?.row === start + index ? cursor.column : undefined)],
  }));
}

/**
 * At most `rows` rows of the draft: its end, or the rows from the cursor's. A cyan `> ` leads the first row shown, or
 * `^ ` when earlier rows are hidden; the others are indented by its width. A focused vim line has its mode at the right
 * end of the first row shown.
 */
export function lineInputLines(request: LineInputLinesRequest): StyledLine[] {
  const lines = request.text.length === 0 ? [placeholderLine(request)] : textLines(request);
  if (!request.focused) {
    return lines;
  }

  return lines.map(({ spans }, index) => {
    const indicator = index === 0 ? modeIndicator(request, request.width - spansWidth(spans)) : undefined;

    return { spans: indicator === undefined ? spans : [...spans, indicator] };
  });
}
