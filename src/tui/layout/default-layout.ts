import type { LayoutNode, UiLayout } from './layout-schema.js';
import type { WidgetId } from './widget-catalog.js';

import { OVERVIEW_TWO_COLUMNS_MIN_COLUMNS } from '../overview-layout.js';
import { DASHBOARD_SPLIT_MIN_COLUMNS } from '../screen-layout.js';

/** The cards under each other, each split off the top of the rest. */
function cardColumn(first: WidgetId, ...rest: readonly WidgetId[]): LayoutNode {
  const [second, ...others] = rest;
  const top: LayoutNode = { type: 'pane', widget: first };

  return second === undefined
    ? top
    : { type: 'split', direction: 'column', children: [top, cardColumn(second, ...others)] };
}

/** The layout of a TUI that nobody has rearranged. */
export const DEFAULT_LAYOUT: UiLayout = {
  dashboard: {
    type: 'split',
    direction: 'row',
    stackBelow: DASHBOARD_SPLIT_MIN_COLUMNS,
    children: [
      { type: 'pane', widget: 'task-list' },
      { type: 'pane', widget: 'task-detail' },
    ],
  },
  taskView: {
    type: 'tabs',
    children: [
      {
        label: 'Overview',
        node: {
          type: 'split',
          direction: 'row',
          ratio: 0.6,
          stackBelow: OVERVIEW_TWO_COLUMNS_MIN_COLUMNS,
          children: [
            cardColumn('stage-times', 'sent-back'),
            cardColumn('now', 'changes', 'links', 'decisions', 'brief-card'),
          ],
        },
      },
      { label: 'Chat', node: { type: 'pane', widget: 'chat' } },
      { label: 'Brief', node: { type: 'pane', widget: 'brief' } },
      { label: 'Context', node: { type: 'pane', widget: 'context' } },
      { label: 'Files', node: { type: 'pane', widget: 'files' } },
      { label: 'Log', node: { type: 'pane', widget: 'log' } },
    ],
  },
};
