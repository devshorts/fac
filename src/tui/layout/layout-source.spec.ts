import { describe, expect, it } from 'vitest';

import type { UiLayout } from './layout-schema.js';

import { pane, row } from '../../testing/layout-trees.js';
import { UiConfigFixture } from '../../testing/ui-config-fixture.js';
import { DEFAULT_LAYOUT } from './default-layout.js';

const ROW: UiLayout = { ...DEFAULT_LAYOUT, dashboard: row(pane('task-list'), pane('task-detail')) };

describe('SavedLayoutSource.current', () => {
  it('returns the same object until the layout changes, and ignores a divider drag', () => {
    const ui = UiConfigFixture.create();
    const store = ui.store();
    const first = store.current();

    ui.preferences().save({ dashboardStackedSplit: 0.4 });
    expect(store.current()).toBe(first);

    ui.store().apply(ROW);
    const second = store.current();
    expect(second).toEqual({ layout: ROW });
    expect(store.current()).toBe(second);
  });

  it('returns a new layout after a reset of only the divider', () => {
    const ui = UiConfigFixture.with('dashboardStackedSplit: 0.4\n');
    const store = ui.store();
    const { layout } = store.current();

    ui.store().reset();

    expect(store.current().layout).toEqual(layout);
    expect(store.current().layout).not.toBe(layout);
  });

  it('shows the last valid layout it loaded when the file breaks', () => {
    const ui = UiConfigFixture.with(`layout: ${JSON.stringify(ROW)}\n`);
    const store = ui.store();
    store.current();

    ui.writeUi('layout: [\n');

    expect(store.current()).toMatchObject({
      layout: ROW,
      problem: { file: ui.uiFile, shown: 'last-valid', issues: [{ path: '' }] },
    });
  });

  it('falls back to the newest layout in the history', () => {
    const ui = UiConfigFixture.create();
    ui.store().apply(ROW);
    ui.writeUi('layout: {dashboard: 1}\n');

    const { layout, problem } = ui.store().current();

    expect(layout).toEqual(ROW);
    expect(problem?.shown).toBe('last-valid');
    expect(problem?.issues.map(issue => issue.path)).toContain('dashboard');
  });

  it('falls back to the default without a history', () => {
    const ui = UiConfigFixture.with('layout:\n');

    expect(ui.store().current()).toMatchObject({ layout: DEFAULT_LAYOUT, problem: { shown: 'default' } });
  });

  it('reports a layout that contains itself', () => {
    const ui = UiConfigFixture.with('layout: &self\n  dashboard: *self\n');
    const store = ui.store();

    expect(store.current().problem?.issues[0]?.message).toContain('nested');
    expect(store.current()).toBe(store.current());
  });
});
