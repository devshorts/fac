import { span, type Span, type StyledLine } from './text/styled-text.js';
import { terminalText } from './text/terminal-text.js';
import { wrapLines } from './text/word-wrap.js';

export interface LineInputLinesRequest {
  readonly text: string;
  /** Shown dim when the text is empty; cut to one row. */
  readonly placeholder: string;
  /** Draws the cyan cursor cell after the last character. */
  readonly focused: boolean;
  /** Columns of a row, the `> ` mark included. */
  readonly width: number;
  /** Rows shown at most, >= 1. */
  readonly rows: number;
}

const MARK = '> ';
/** In place of MARK while earlier rows of the text are hidden. */
const HIDDEN_ROWS_MARK = '^ ';
const CURSOR: Span = span(' ', 'ink', { background: 'cyan' });
const LINE_BREAK = /\r\n|\r|\n/;

/** Columns a row of text can use: the mark and the cursor keep theirs, so focus never changes the wrap. */
function textColumns(width: number): number {
  return Math.max(width - MARK.length - CURSOR.text.length, 0);
}

function wrappedRows(text: string, width: number): string[] {
  return wrapLines(text.split(LINE_BREAK).map(terminalText), textColumns(width));
}

/** Wrapped rows of the whole text, >= 1. The same with and without focus. */
export function lineInputRowCount(text: string, width: number): number {
  return wrappedRows(text, width).length;
}

/**
 * The last min(row count, rows) rows. A cyan `> ` leads the first row shown, or `^ ` when earlier rows are hidden; the
 * others are indented by its width.
 */
export function lineInputLines({ text, placeholder, focused, width, rows }: LineInputLinesRequest): StyledLine[] {
  const cursor = focused ? [CURSOR] : [];
  if (text.length === 0) {
    return [{ spans: [span(MARK, 'cyan'), ...cursor, span(placeholder.slice(0, textColumns(width)), 'dim')] }];
  }
  const wrapped = wrappedRows(text, width);
  const shown = wrapped.slice(-rows);
  const mark = span(shown.length < wrapped.length ? HIDDEN_ROWS_MARK : MARK, 'cyan');
  const indent = span(' '.repeat(MARK.length), 'text');

  return shown.map((row, index) => ({
    spans: [index === 0 ? mark : indent, span(row, 'text'), ...(index === shown.length - 1 ? cursor : [])],
  }));
}
