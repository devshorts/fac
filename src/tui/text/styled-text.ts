import type { Tone } from './theme.js';

import { displayWidth } from './display-width.js';

export interface Span {
  readonly text: string;
  readonly tone: Tone;
  readonly bold?: boolean;
  readonly underline?: boolean;
  readonly background?: Tone;
  /**
   * Link target. Kept out of `text`, so widths count visible columns only. StyledLineText emits OSC 8
   * around the text; the hit-test model opens it on a left click. Only values that passed `safeLinkUrl`.
   */
  readonly url?: string;
}

export interface StyledLine {
  readonly spans: readonly Span[];
}

export type SpanStyle = Pick<Span, 'background' | 'bold' | 'underline' | 'url'>;

export function span(text: string, tone: Tone, style: SpanStyle = {}): Span {
  return { text, tone, ...style };
}

export function plainLine(text: string, tone: Tone = 'text'): StyledLine {
  return { spans: text.length === 0 ? [] : [span(text, tone)] };
}

/** Concatenated span text; tests and width checks use it. */
export function lineText(line: StyledLine): string {
  return line.spans.map(piece => piece.text).join('');
}

/** Visible columns of the spans. Measured as one text, because a character can cross two spans. */
export function spansWidth(spans: readonly Span[]): number {
  return displayWidth(lineText({ spans }));
}

export const EMPTY_LINE: StyledLine = { spans: [] };
