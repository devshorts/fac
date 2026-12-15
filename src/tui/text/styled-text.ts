import type { Tone } from './theme.js';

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

export type SpanStyle = Pick<Span, 'bold' | 'underline' | 'background' | 'url'>;

export function span(text: string, tone: Tone, style: SpanStyle = {}): Span {
  return { text, tone, ...style };
}

export function plainLine(text: string, tone: Tone = 'text'): StyledLine {
  return { spans: text.length === 0 ? [] : [span(text, tone)] };
}

/** Concatenated span text; tests and width checks use it. */
export function lineText(line: StyledLine): string {
  return line.spans.map((piece) => piece.text).join('');
}

/** Visible columns of the spans. */
export function spansWidth(spans: readonly Span[]): number {
  return spans.reduce((total, piece) => total + piece.text.length, 0);
}

export const EMPTY_LINE: StyledLine = { spans: [] };
