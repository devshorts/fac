import { Box, Text } from 'ink';

import { StyledLineText } from '../text/styled-line.js';
import { type Span } from '../text/styled-text.js';
import { tabStripSpans } from '../text/tab-strip-spans.js';
import { BORDER_COLOR } from '../text/theme.js';
import { tabStripCells, type ViewTab } from './task-view-state.js';

export interface ViewTabStripProps {
  readonly active: ViewTab;
  readonly fileCount: number;
  /** true: selected tab filled (background cyan, ink text, bold); false: selected tab cyan, bold, underlined. */
  readonly barFocused: boolean;
}

function stripSpans(active: ViewTab, fileCount: number, barFocused: boolean): Span[] {
  const cells = tabStripCells(fileCount).map((cell) => ({ id: cell.tab, label: cell.label }));
  return tabStripSpans(cells, active, barFocused);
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
