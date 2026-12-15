import { visibleInputText } from './line-editor.js';
import { span, type Span } from './text/styled-text.js';

export interface LineInputSpansRequest {
  readonly text: string;
  /** Shown dim when the text is empty. */
  readonly placeholder: string;
  /** Draws the cyan cursor cell. */
  readonly focused: boolean;
  /** Columns of the row, the `> ` mark included. */
  readonly width: number;
}

const MARK = '> ';

/** One row of line input: a cyan `> `, the tail of the text that fits, and a cursor cell when focused. */
export function lineInputSpans(request: LineInputSpansRequest): Span[] {
  const room = Math.max(request.width - MARK.length, 0);
  const cursor = request.focused ? [span(' ', 'ink', { background: 'cyan' })] : [];
  if (request.text.length === 0) {
    return [span(MARK, 'cyan'), ...cursor, span(request.placeholder.slice(0, Math.max(room - 1, 0)), 'dim')];
  }
  const shown = visibleInputText(request.text, request.focused ? room : room + 1);

  return [span(MARK, 'cyan'), span(shown, 'text'), ...cursor];
}
