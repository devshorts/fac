import { Box, Text } from 'ink';

import { StyledLineText } from '../text/styled-line.js';
import { span, type Span } from '../text/styled-text.js';
import { BORDER_COLOR } from '../text/theme.js';
import { tabStripCells, type ViewTab } from './task-view-state.js';

export interface ViewTabStripProps {
  readonly active: ViewTab;
  readonly fileCount: number;
  /** true: selected tab filled (background cyan, ink text, bold); false: selected tab cyan, bold, underlined. */
  readonly barFocused: boolean;
}

function labelSpan(text: string, selected: boolean, barFocused: boolean): Span {
  if (!selected) return span(text, 'dim');
  return barFocused ? span(text, 'ink', { background: 'cyan', bold: true }) : span(text, 'cyan', { bold: true, underline: true });
}

function stripSpans(active: ViewTab, fileCount: number, barFocused: boolean): Span[] {
  return tabStripCells(fileCount).flatMap((cell, index) => [
    ...(index === 0 ? [] : [span(' ', 'dim')]),
    labelSpan(` ${cell.label} `, cell.tab === active, barFocused),
  ]);
}

/** The five tab labels on one row, then a one-row rule in the border colour. */
export function ViewTabStrip({ active, fileCount, barFocused }: ViewTabStripProps) {
  return (
    <Box flexDirection="column" height={2} flexShrink={0}>
      <StyledLineText line={{ spans: stripSpans(active, fileCount, barFocused) }} />
      <Box
        borderStyle="round"
        borderTop={false}
        borderLeft={false}
        borderRight={false}
        borderColor={BORDER_COLOR}
        height={1}
        overflow="hidden"
      >
        <Text> </Text>
      </Box>
    </Box>
  );
}
