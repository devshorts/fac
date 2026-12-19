import { describe, expect, it } from 'vitest';

import type { LayoutNode, TabsNode } from './layout-schema.js';
import type { WidgetId } from './widget-catalog.js';

import { DEFAULT_LAYOUT } from './default-layout.js';
import { validateLayout } from './layout-validation.js';

function widgetsIn(node: LayoutNode): WidgetId[] {
  return node.type === 'pane' ? [node.widget] : node.children.flatMap(widgetsIn);
}

function defaultTabs(): TabsNode['children'] {
  const { taskView } = DEFAULT_LAYOUT;

  return taskView.type === 'tabs' ? taskView.children : [];
}

describe('DEFAULT_LAYOUT', () => {
  it('is valid', () => {
    expect(validateLayout(DEFAULT_LAYOUT)).toEqual({ ok: true, layout: DEFAULT_LAYOUT });
  });

  it("has today's tabs in order", () => {
    expect(defaultTabs().map(tab => tab.label)).toEqual([
      'Overview',
      'Chat',
      'Brief',
      'Context',
      'Files',
      'Log',
      'Timing',
    ]);
  });

  it("has today's cards on Overview and one widget on each other tab", () => {
    const [overview = [], ...others] = defaultTabs().map(tab => widgetsIn(tab.node));

    expect(overview).toEqual(['stage-times', 'sent-back', 'now', 'changes', 'links', 'decisions', 'brief-card']);
    expect(others).toEqual([['chat'], ['brief'], ['context'], ['files'], ['log'], ['timing']]);
  });

  it('survives a JSON round trip', () => {
    const parsed: unknown = JSON.parse(JSON.stringify(DEFAULT_LAYOUT));

    expect(validateLayout(parsed)).toEqual({ ok: true, layout: DEFAULT_LAYOUT });
  });
});
