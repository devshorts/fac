import { Box, Text } from 'ink';

import type { GraphTextLine } from '../graph/graph-text.js';

const MIN_VIEWPORT_LINES = 5;
/** Rows around the tree: overlay border (2), position line, close hint, status line and key footer. */
const CHROME_ROWS = 6;

/** Tree lines that fit under the task list; never fewer than MIN_VIEWPORT_LINES. */
export function graphViewportLines(screen: { rows: number; listRows: number }): number {
  return Math.max(MIN_VIEWPORT_LINES, screen.rows - screen.listRows - CHROME_ROWS);
}

export interface GraphOverlayProps {
  readonly lines: readonly GraphTextLine[];
  /** First visible line index, already clamped. */
  readonly scroll: number;
  readonly height: number;
}

function GraphLine({ line }: { readonly line: GraphTextLine }) {
  return (
    <Text wrap="truncate-end" dimColor={line.tone === 'dim'} bold={line.tone === 'highlight'}>
      {line.text}
    </Text>
  );
}

/** The `fac graph` tree in the help overlay's frame; a position line appears only when the tree overflows. */
export function GraphOverlay({ lines, scroll, height }: GraphOverlayProps) {
  const visible = lines.slice(scroll, scroll + height);
  const overflows = lines.length > height;
  return (
    <Box flexDirection="column" borderStyle="double" paddingX={1}>
      {visible.map((line, index) => (
        <GraphLine key={scroll + index} line={line} />
      ))}
      {overflows ? <Text dimColor>{`lines ${scroll + 1}-${scroll + visible.length} of ${lines.length}`}</Text> : null}
      <Text dimColor>up/down scroll, esc close</Text>
    </Box>
  );
}
