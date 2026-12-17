import type { LayoutNode, PaneNode, SplitNode } from '../tui/layout/layout-schema.js';

import { DEFAULT_LAYOUT } from '../tui/layout/default-layout.js';
import { type WidgetCatalog, type WidgetId, WIDGETS } from '../tui/layout/widget-catalog.js';
import { type TaskViewTabs, taskViewTabs } from '../tui/task-view/task-view-tabs.js';

/** The tabs of DEFAULT_LAYOUT. */
export const DEFAULT_TABS: TaskViewTabs = taskViewTabs(DEFAULT_LAYOUT);

/** WIDGETS, but `log` has two views: `narrow`, its default, and `wide`. */
export const TWO_VIEW_LOG_CATALOG: WidgetCatalog = {
  ...WIDGETS,
  log: {
    screen: 'taskView',
    required: false,
    views: [
      { name: 'narrow', minColumns: 30, minRows: 4 },
      { name: 'wide', minColumns: 90, minRows: 4 },
    ],
  },
};

type SplitOptions = Pick<SplitNode, 'ratio' | 'stackBelow'>;

export function pane(widget: WidgetId, view?: string): PaneNode {
  return view === undefined ? { type: 'pane', widget } : { type: 'pane', widget, view };
}

export function row(first: LayoutNode, second: LayoutNode, options: SplitOptions = {}): SplitNode {
  return { type: 'split', direction: 'row', ...options, children: [first, second] };
}

export function column(first: LayoutNode, second: LayoutNode, options: SplitOptions = {}): SplitNode {
  return { type: 'split', direction: 'column', ...options, children: [first, second] };
}
