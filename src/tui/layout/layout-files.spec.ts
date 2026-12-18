import { describe, expect, it } from 'vitest';

import type { UiLayout } from './layout-schema.js';

import { pane, row } from '../../testing/layout-trees.js';
import { UiConfigFixture } from '../../testing/ui-config-fixture.js';
import { DEFAULT_LAYOUT } from './default-layout.js';
import { openLayoutFiles, readSavedLayout } from './layout-files.js';
import { SavedLayoutSource } from './layout-source.js';
import { LayoutStore } from './layout-store.js';

const ROW: UiLayout = { ...DEFAULT_LAYOUT, dashboard: row(pane('task-list'), pane('task-detail')) };

describe('readSavedLayout', () => {
  it('returns the default when the file has no layout', () => {
    const ui = UiConfigFixture.create();

    const saved = readSavedLayout(openLayoutFiles(ui.paths).ui);

    expect(saved).toEqual({ content: { ok: true, values: {} }, result: { ok: true, layout: DEFAULT_LAYOUT } });
  });

  it('returns the saved layout with the values around it', () => {
    const ui = UiConfigFixture.with(`theme: mine\nlayout: ${JSON.stringify(ROW)}\n`);

    const { content, result } = readSavedLayout(openLayoutFiles(ui.paths).ui);

    expect(result).toEqual({ ok: true, layout: ROW });
    expect(content.ok && content.values.theme).toBe('mine');
  });

  it.each([
    ['malformed YAML', 'layout: [\n', ''],
    ['an invalid tree', 'layout: {dashboard: 1}\n', 'dashboard'],
  ])('names the problem in %s', (_name, yaml, issuePath) => {
    const ui = UiConfigFixture.with(yaml);

    const { result } = readSavedLayout(openLayoutFiles(ui.paths).ui);

    expect(result.ok).toBe(false);
    expect(result.ok ? [] : result.issues.map(issue => issue.path)).toContain(issuePath);
  });
});

describe('openLayoutFiles', () => {
  it('gives a store and a source the same layout', () => {
    const files = openLayoutFiles(UiConfigFixture.create().paths);
    const store = new LayoutStore(files);
    const source = new SavedLayoutSource(files);

    store.apply(ROW);
    expect(source.current()).toEqual({ layout: ROW });

    store.undo();
    expect(source.current()).toEqual({ layout: DEFAULT_LAYOUT });
  });
});
