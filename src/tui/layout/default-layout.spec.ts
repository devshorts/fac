import { describe, expect, it } from 'vitest';

import type { OverviewCard } from '../task-view/overview-card-specs.js';
import type { LayoutNode, TabsNode } from './layout-schema.js';
import type { WidgetId } from './widget-catalog.js';

import { OVERVIEW_CARDS, tabLabel, VIEW_TABS } from '../task-view/task-view-state.js';
import { DEFAULT_LAYOUT } from './default-layout.js';
import { validateLayout } from './layout-validation.js';

const CARD_WIDGETS: Record<OverviewCard, WidgetId> = {
  stageTimes: 'stage-times',
  sentBack: 'sent-back',
  now: 'now',
  changes: 'changes',
  links: 'links',
  decisions: 'decisions',
  brief: 'brief-card',
};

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
    const labels = VIEW_TABS.map(tab => tabLabel(tab, 0).replace(' (0)', ''));

    expect(defaultTabs().map(tab => tab.label)).toEqual(labels);
  });

  it("has today's cards on Overview and one widget on each other tab", () => {
    const [overview = [], ...others] = defaultTabs().map(tab => widgetsIn(tab.node));

    expect(overview).toEqual(OVERVIEW_CARDS.map(card => CARD_WIDGETS[card]));
    expect(others).toEqual(VIEW_TABS.filter(tab => tab !== 'overview').map(tab => [tab]));
  });

  it('survives a JSON round trip', () => {
    const parsed: unknown = JSON.parse(JSON.stringify(DEFAULT_LAYOUT));

    expect(validateLayout(parsed)).toEqual({ ok: true, layout: DEFAULT_LAYOUT });
  });
});
