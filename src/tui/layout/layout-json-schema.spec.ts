import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { column, pane, row, TWO_VIEW_LOG_CATALOG } from '../../testing/layout-trees.js';
import { DEFAULT_LAYOUT } from './default-layout.js';
import { layoutJsonSchema } from './layout-json-schema.js';
import { UiLayoutSchema } from './layout-schema.js';
import { WIDGET_IDS, type WidgetCatalog, WIDGETS } from './widget-catalog.js';

const LIST = pane('task-list');
const DETAIL = pane('task-detail');

/** Undoes the TypeScript type, as a schema that came from stdout has none. */
function asSchema(catalog?: WidgetCatalog) {
  return JSON.parse(JSON.stringify(layoutJsonSchema(catalog))) as {
    description: string;
    $defs: Record<string, { description?: string; oneOf: unknown[] }>;
  };
}

describe('layoutJsonSchema', () => {
  it('names every node type and widget', () => {
    const { $defs, description } = asSchema();

    expect(Object.keys($defs).sort()).toEqual(['LayoutNode', 'Pane', 'Split', 'Tabs', 'Widget']);
    expect(Object.values($defs).every(node => (node.description ?? '') !== '')).toBe(true);
    expect(description).toContain('once');
    expect(description).toContain('only Overview cards share a tab');

    expect($defs.Widget?.oneOf).toEqual(
      WIDGET_IDS.map(id => {
        const { screen, required, shows, views } = WIDGETS[id];
        const sizes = views.map(({ name, minColumns, minRows }) => ({ name, minColumns, minRows }));

        return { const: id, description: shows, 'x-widget': { screen, required, views: sizes } };
      })
    );
  });

  it('describes the widgets of another catalog', () => {
    const { $defs } = asSchema(TWO_VIEW_LOG_CATALOG);

    expect($defs.Widget?.oneOf).toContainEqual(
      expect.objectContaining({
        const: 'log',
        'x-widget': expect.objectContaining({
          views: [
            { name: 'narrow', minColumns: 30, minRows: 4 },
            { name: 'wide', minColumns: 90, minRows: 4 },
          ],
        }) as unknown,
      })
    );
  });

  it.each([
    { name: 'the default layout', dashboard: DEFAULT_LAYOUT.dashboard, valid: true },
    { name: 'nested splits', dashboard: row(column(LIST, DETAIL, { ratio: 0.3 }), LIST), valid: true },
    { name: 'an unknown widget', dashboard: row(LIST, { type: 'pane', widget: 'clock' } as never), valid: false },
    { name: 'a split with one child', dashboard: { ...row(LIST, DETAIL), children: [LIST] }, valid: false },
    { name: 'a ratio of 1', dashboard: row(LIST, DETAIL, { ratio: 1 }), valid: false },
    { name: 'an unknown field', dashboard: { ...row(LIST, DETAIL), color: 'red' }, valid: false },
  ])('has the field rules of the validator for $name', ({ dashboard, valid }) => {
    const layout = { ...DEFAULT_LAYOUT, dashboard };

    expect(z.fromJSONSchema(layoutJsonSchema()).safeParse(layout).success).toBe(valid);
    expect(UiLayoutSchema.safeParse(layout).success).toBe(valid);
  });
});
