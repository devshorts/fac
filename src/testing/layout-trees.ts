import type { LayoutNode, PaneNode, SplitNode } from '../tui/layout/layout-schema.js';
import type { WidgetId } from '../tui/layout/widget-catalog.js';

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
