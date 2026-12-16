import type { UiLayout } from './layout-schema.js';

import { DASHBOARD_SPLIT_MIN_COLUMNS, OVERVIEW_SIDE_BY_SIDE_MIN_COLUMNS } from '../screen-layout.js';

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
          direction: 'column',
          children: [
            {
              type: 'split',
              direction: 'row',
              ratio: 0.6,
              stackBelow: OVERVIEW_SIDE_BY_SIDE_MIN_COLUMNS,
              children: [
                { type: 'pane', widget: 'brief-card' },
                { type: 'pane', widget: 'artifacts' },
              ],
            },
            {
              type: 'split',
              direction: 'column',
              children: [
                { type: 'pane', widget: 'decisions' },
                { type: 'pane', widget: 'live-chat' },
              ],
            },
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
