import { describe, expect, it } from 'vitest';

import type { UiLayout } from './layout-schema.js';

import { pane, row } from '../../testing/layout-trees.js';
import { UiConfigFixture } from '../../testing/ui-config-fixture.js';
import { DEFAULT_LAYOUT } from './default-layout.js';

const ROW: UiLayout = { ...DEFAULT_LAYOUT, dashboard: row(pane('task-list'), pane('task-detail')) };

describe('SavedLayoutSource.current', () => {
  it('returns the same object until the layout changes, and ignores a divider drag', () => {
    const ui = UiConfigFixture.create();
    const source = ui.source();
    const first = source.current();

    ui.preferences().save({ dashboardStackedSplit: 0.4 });
    expect(source.current()).toBe(first);

    ui.store().apply(ROW);
    const second = source.current();
    expect(second).toEqual({ layout: ROW });
    expect(source.current()).toBe(second);
  });

  it('returns a new layout after a reset of only the divider', () => {
    const ui = UiConfigFixture.with('dashboardStackedSplit: 0.4\n');
    const source = ui.source();
    const { layout } = source.current();

    ui.store().reset();

    expect(source.current().layout).toEqual(layout);
    expect(source.current().layout).not.toBe(layout);
  });

  it('shows the last valid layout it loaded when the file breaks', () => {
    const ui = UiConfigFixture.with(`layout: ${JSON.stringify(ROW)}\n`);
    const source = ui.source();
    source.current();

    ui.writeUi('layout: [\n');

    expect(source.current()).toMatchObject({
      layout: ROW,
      problem: { file: ui.uiFile, shown: 'last-valid', issues: [{ path: '' }] },
    });
  });

  it('falls back to the newest layout in the history', () => {
    const ui = UiConfigFixture.create();
    ui.store().apply(ROW);
    ui.writeUi('layout: {dashboard: 1}\n');

    const { layout, problem } = ui.source().current();

    expect(layout).toEqual(ROW);
    expect(problem?.shown).toBe('last-valid');
    expect(problem?.issues.map(issue => issue.path)).toContain('dashboard');
  });

  it('falls back to the default without a history', () => {
    const ui = UiConfigFixture.with('layout:\n');

    expect(ui.source().current()).toMatchObject({ layout: DEFAULT_LAYOUT, problem: { shown: 'default' } });
  });

  it('reports a layout that contains itself', () => {
    const ui = UiConfigFixture.with('layout: &self\n  dashboard: *self\n');
    const source = ui.source();

    expect(source.current().problem?.issues[0]?.message).toContain('nested');
    expect(source.current()).toBe(source.current());
  });
});
