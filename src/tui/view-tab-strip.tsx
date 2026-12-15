import { Box, Text } from 'ink';

import { tabId, tabLabel, type ViewTab } from './task-view-state.js';

export interface ViewTabStripProps {
  readonly tabs: readonly ViewTab[];
  readonly active: ViewTab;
}

/** Active tab: `[label]` bold, inverse, cyan; inactive: ` label ` dim. Wraps rather than hiding tabs. */
export function ViewTabStrip({ tabs, active }: ViewTabStripProps) {
  const activeId = tabId(active);
  return (
    <Box flexWrap="wrap">
      {tabs.map((tab) =>
        tabId(tab) === activeId ? (
          <Text key={tabId(tab)} bold inverse color="cyan">{`[${tabLabel(tab)}]`}</Text>
        ) : (
          <Text key={tabId(tab)} dimColor>{` ${tabLabel(tab)} `}</Text>
        ),
      )}
    </Box>
  );
}
