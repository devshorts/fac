import { Box } from 'ink';

import { StyledLineText } from './styled-line.js';
import { EMPTY_LINE, plainLine, type StyledLine } from './styled-text.js';

export interface TextViewportProps {
  readonly lines: readonly StyledLine[];
  /** First visible line index, already clamped. */
  readonly scroll: number;
  /** Rows of text, the position line excluded. */
  readonly height: number;
  /** Shown dim on the first row when there are no lines. */
  readonly emptyText: string;
  /** Show the dim `lines a-b of n` row (Brief, Log, reader); false for Chat. */
  readonly position: boolean;
}

function positionLine(lines: readonly StyledLine[], scroll: number, shown: number): StyledLine {
  return lines.length === 0 ? EMPTY_LINE : plainLine(`lines ${scroll + 1}-${scroll + shown} of ${lines.length}`, 'dim');
}

function visibleRows(
  lines: readonly StyledLine[],
  window: { scroll: number; rows: number; emptyText: string }
): StyledLine[] {
  const visible =
    lines.length === 0 ? [plainLine(window.emptyText, 'dim')] : lines.slice(window.scroll, window.scroll + window.rows);

  const blanks = Array.from({ length: Math.max(window.rows - visible.length, 0) }, () => EMPTY_LINE);

  return [...visible, ...blanks].slice(0, window.rows);
}

/** Exactly `height` rows starting at `scroll` (blank-padded), then the position row when asked. */
export function TextViewport({ lines, scroll, height, emptyText, position }: TextViewportProps) {
  const rows = Math.max(height, 0);
  const shown = Math.min(Math.max(lines.length - scroll, 0), rows);

  return (
    <Box flexDirection="column" height={rows + (position ? 1 : 0)} overflow="hidden" flexShrink={0}>
      {visibleRows(lines, { scroll, rows, emptyText }).map((line, index) => (
        <StyledLineText key={index} line={line} />
      ))}
      {position ? <StyledLineText line={positionLine(lines, scroll, shown)} /> : null}
    </Box>
  );
}
