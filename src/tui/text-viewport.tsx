import { Box, Text } from 'ink';

import { StyledLineText } from './styled-line.js';
import type { StyledLine } from './task-view-model.js';

export interface TextViewportProps {
  readonly lines: readonly StyledLine[];
  /** First visible line index, already clamped. */
  readonly scroll: number;
  readonly height: number;
  /** Shown instead of the viewport when there are no lines. */
  readonly emptyText: string;
}

/** `height` lines starting at `scroll`, then a dim `lines <from>-<to> of <total>` position line. */
export function TextViewport({ lines, scroll, height, emptyText }: TextViewportProps) {
  if (lines.length === 0) {
    return <Text dimColor>{emptyText}</Text>;
  }
  const visible = lines.slice(scroll, scroll + height);
  return (
    <Box flexDirection="column">
      {visible.map((line, index) => (
        <StyledLineText key={scroll + index} line={line} />
      ))}
      <Text dimColor>{`lines ${scroll + 1}-${scroll + visible.length} of ${lines.length}`}</Text>
    </Box>
  );
}
