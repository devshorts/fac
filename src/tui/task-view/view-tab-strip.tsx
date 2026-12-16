import { Box, Text } from 'ink';

import { StyledLineText } from '../text/styled-line.js';
import { type Span } from '../text/styled-text.js';
import { tabStripSpans } from '../text/tab-strip-spans.js';
import { useTheme } from '../text/theme.js';
import { tabStripCells, type ViewTab } from './task-view-state.js';

export interface ViewTabStripProps {
  readonly active: ViewTab;
  readonly fileCount: number;
  /** true: selected tab filled (background cyan, ink text, bold); false: selected tab cyan, bold, underlined. */
  readonly barFocused: boolean;
}

function stripSpans(active: ViewTab, fileCount: number, barFocused: boolean): Span[] {
  const cells = tabStripCells(fileCount).map(cell => ({ id: cell.tab, label: cell.label }));

  return tabStripSpans(cells, active, barFocused);
}

/** The tab labels on one row, then a one-row rule in the border colour. */
export function ViewTabStrip({ active, fileCount, barFocused }: ViewTabStripProps) {
  const { border } = useTheme();

  return (
    <Box flexDirection="column" height={2} flexShrink={0}>
      <StyledLineText line={{ spans: stripSpans(active, fileCount, barFocused) }} />
      <Box
        borderStyle="round"
        borderTop={false}
        borderLeft={false}
        borderRight={false}
        borderColor={border.color}
        borderDimColor={border.dimColor}
        height={1}
        overflow="hidden"
      >
        <Text> </Text>
      </Box>
    </Box>
  );
}
