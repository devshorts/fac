import type { StyledLine } from '../tui/text/styled-text.js';

/** Each span of the line as [text, tone]; empty for no line. */
export function tonesOf(line: StyledLine | undefined): [string, string][] {
  return (line?.spans ?? []).map((piece) => [piece.text, piece.tone]);
}
