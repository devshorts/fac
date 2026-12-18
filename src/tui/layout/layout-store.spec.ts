import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import type { LayoutNode, UiLayout } from './layout-schema.js';

import { FactoryError } from '../../engine/errors.js';
import { column, pane, row } from '../../testing/layout-trees.js';
import { UiConfigFixture } from '../../testing/ui-config-fixture.js';
import { DEFAULT_LAYOUT } from './default-layout.js';

const LIST = pane('task-list');
const DETAIL = pane('task-detail');
const ROW = dashboardOf(row(LIST, DETAIL));
const SWAPPED = dashboardOf(column(DETAIL, LIST));
const CHAT_ONLY: UiLayout = { ...DEFAULT_LAYOUT, taskView: pane('chat') };

function dashboardOf(dashboard: LayoutNode): UiLayout {
  return { ...DEFAULT_LAYOUT, dashboard };
}

function historyLength(ui: UiConfigFixture): number {
  return (JSON.parse(ui.contents().history ?? '{}') as { snapshots: unknown[] }).snapshots.length;
}

describe('LayoutStore.apply', () => {
  it('saves beside the other preferences', () => {
    const ui = UiConfigFixture.with('theme: mine\n');

    expect(ui.store().apply(ROW)).toEqual({ ok: true, changed: true });

    expect(ui.source().current()).toEqual({ layout: ROW });
    expect(ui.readUi()).toEqual({ theme: 'mine', layout: ROW });
  });

  it('clears the saved ratios, so that the screen matches the tree', () => {
    const ui = UiConfigFixture.with('dashboardSplit: 0.3\ndashboardStackedSplit: 0.4\n');

    ui.store().apply(ROW);

    expect(ui.preferences().load()).toEqual({});
  });

  it('writes nothing when the layout is already like that', () => {
    const ui = UiConfigFixture.create();
    expect(ui.store().apply(DEFAULT_LAYOUT)).toMatchObject({ ok: true, changed: false });
    expect(ui.contents()).toEqual({ ui: undefined, history: undefined });

    ui.store().apply(ROW);
    const before = ui.contents();

    expect(ui.store().apply(ROW)).toMatchObject({ ok: true, changed: false });
    expect(ui.contents()).toEqual(before);
  });

  it('stores a tree equal to the default as no layout', () => {
    const ui = UiConfigFixture.create();
    ui.store().apply(ROW);

    ui.store().apply(DEFAULT_LAYOUT);

    expect(ui.readUi()).toEqual({});
  });

  it('writes nothing when the tree is invalid', () => {
    const ui = UiConfigFixture.with('theme: mine\n');
    ui.store().apply(ROW);
    const before = ui.contents();

    const result = ui.store().apply(dashboardOf(row(LIST, DETAIL, { ratio: 7 })));

    expect(result).toMatchObject({ ok: false, issues: [{ path: 'dashboard.ratio' }] });
    expect(ui.contents()).toEqual(before);
  });

  it('keeps at most 20 layouts', () => {
    const ui = UiConfigFixture.create();

    for (let turn = 1; turn <= 25; turn += 1) {
      ui.store().apply(dashboardOf(row(LIST, DETAIL, { ratio: turn / 100 })));
    }

    expect(historyLength(ui)).toBe(20);
  });

  it('refuses to replace a file it cannot read', () => {
    const ui = UiConfigFixture.with('layout: [\n');

    expect(() => ui.store().apply(ROW)).toThrow(FactoryError);

    expect(ui.contents()).toEqual({ ui: 'layout: [\n', history: undefined });
  });

  it('names the problem when it cannot write', () => {
    const ui = UiConfigFixture.create();
    fs.writeFileSync(path.dirname(ui.uiFile), 'a file, not a directory');

    expect(() => ui.store().apply(ROW)).toThrow(FactoryError);
  });
});

describe('LayoutStore.undo', () => {
  it('steps back through every layout, and through a reset', () => {
    const ui = UiConfigFixture.create();
    ui.store().apply(ROW);
    ui.store().apply(SWAPPED);
    expect(ui.store().reset()).toEqual({ changed: true });

    for (const earlier of [SWAPPED, ROW, DEFAULT_LAYOUT]) {
      expect(ui.store().undo()).toBe('restored');
      expect(ui.source().current()).toEqual({ layout: earlier });
    }

    expect(ui.store().undo()).toBe('nothing-to-undo');
  });

  it('restores the divider, which is not a step of its own', () => {
    const ui = UiConfigFixture.create();
    ui.store().apply(ROW);
    ui.preferences().save({ dashboardSplit: 0.4 });
    ui.store().apply(SWAPPED);

    ui.store().undo();

    expect(ui.source().current().layout).toEqual(ROW);
    expect(ui.preferences().load()).toEqual({ dashboardSplit: 0.4 });

    ui.store().undo();
    expect(ui.source().current().layout).toEqual(DEFAULT_LAYOUT);
    expect(ui.store().undo()).toBe('nothing-to-undo');
  });

  it('restores the last valid layout after a broken edit', () => {
    const ui = UiConfigFixture.create();
    ui.store().apply(ROW);
    ui.writeUi('layout: {dashboard: 1}\n');

    expect(ui.store().undo()).toBe('restored');

    expect(ui.source().current()).toEqual({ layout: ROW });
  });

  it.each([
    ['apply', ROW, (ui: UiConfigFixture) => ui.store().apply(ROW)],
    ['reset', DEFAULT_LAYOUT, (ui: UiConfigFixture) => ui.store().reset()],
  ] as const)('counts a layout once when %s repairs a broken edit with the newest one', (_name, newest, repair) => {
    const ui = UiConfigFixture.create();
    ui.store().apply(SWAPPED);
    ui.store().apply(newest);
    ui.writeUi('layout: {dashboard: 1}\n');
    repair(ui);
    expect(ui.source().current()).toEqual({ layout: newest });

    expect(ui.store().undo()).toBe('restored');

    expect(ui.source().current()).toEqual({ layout: SWAPPED });
  });

  it('keeps a valid hand edit as a step', () => {
    const ui = UiConfigFixture.create();
    ui.store().apply(ROW);
    ui.writeUi(`layout: ${JSON.stringify(CHAT_ONLY)}\n`);
    ui.store().apply(SWAPPED);

    ui.store().undo();

    expect(ui.source().current().layout).toEqual(CHAT_ONLY);
  });
});

describe('LayoutStore.reset', () => {
  it('clears the layout and the ratios and keeps the rest', () => {
    const ui = UiConfigFixture.with('theme: mine\n');
    ui.store().apply(ROW);
    ui.preferences().save({ dashboardSplit: 0.4 });

    expect(ui.store().reset()).toEqual({ changed: true });

    expect(ui.readUi()).toEqual({ theme: 'mine' });
    expect(ui.store().reset()).toEqual({ changed: false });
  });

  it('replaces an invalid layout', () => {
    const ui = UiConfigFixture.with('layout: 1\n');

    expect(ui.store().reset()).toEqual({ changed: true });

    expect(ui.source().current()).toEqual({ layout: DEFAULT_LAYOUT });
  });
});
