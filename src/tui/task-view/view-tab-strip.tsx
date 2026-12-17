import { Box, Text } from 'ink';

import { StyledLineText } from '../text/styled-line.js';
import { type Span } from '../text/styled-text.js';
import { tabStripSpans } from '../text/tab-strip-spans.js';
import { useTheme } from '../text/theme.js';
import { clipSpans } from '../text/word-wrap.js';
import { tabStripCells, type TaskViewTabs } from './task-view-tabs.js';

export interface ViewTabStripProps {
  readonly tabs: TaskViewTabs;
  /** Index of the selected tab. */
  readonly active: number | undefined;
  readonly fileCount: number;
  /** true: selected tab filled (background cyan, ink text, bold); false: selected tab cyan, bold, underlined. */
  readonly barFocused: boolean;
  /** The labels are cut to this width. */
  readonly columns: number;
}

function stripSpans({ tabs, active, fileCount, barFocused, columns }: ViewTabStripProps): Span[] {
  const cells = tabStripCells(tabs, fileCount).map(cell => ({ id: String(cell.tab), label: cell.label }));

  return clipSpans(tabStripSpans(cells, String(active), barFocused), columns);
}

/** The tab labels on one row, then a one-row rule in the border colour. */
export function ViewTabStrip(props: ViewTabStripProps) {
  const { border } = useTheme();

  return (
    <Box flexDirection="column" height={2} flexShrink={0}>
      <StyledLineText line={{ spans: stripSpans(props) }} />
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
