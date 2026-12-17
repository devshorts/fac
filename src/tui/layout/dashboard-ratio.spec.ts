import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { parse as parseYaml } from 'yaml';

import type { LayoutNode, UiLayout } from './layout-schema.js';

import { column, pane, row } from '../../testing/layout-trees.js';
import { FileUiPreferences } from '../ui-preferences.js';
import { saveDashboardRatio, withDashboardRatio, withSavedRatio } from './dashboard-ratio.js';
import { DEFAULT_LAYOUT } from './default-layout.js';

const LIST = pane('task-list');
const DETAIL = pane('task-detail');

function dashboardOf(dashboard: LayoutNode): UiLayout {
  return { ...DEFAULT_LAYOUT, dashboard };
}

function ratioOf({ dashboard }: UiLayout): number | undefined {
  return dashboard.type === 'split' ? dashboard.ratio : undefined;
}

/** A ui.yml with both ratios and a key of another tool, removed when the test ends. */
function savedPreferences(): { file: string; preferences: FileUiPreferences } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-dashboard-ratio-'));

  onTestFinished(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const file = path.join(dir, 'ui.yml');
  fs.writeFileSync(file, 'dashboardSplit: 0.25\ndashboardStackedSplit: 0.75\ntheme: mine\n');

  return { file, preferences: new FileUiPreferences(file) };
}

describe('withDashboardRatio', () => {
  it('sets and removes the ratio of the dashboard split and nothing else', () => {
    const layout = dashboardOf(row(LIST, DETAIL, { stackBelow: 90 }));

    const set = withDashboardRatio(layout, 0.4);

    expect(set).toEqual(dashboardOf(row(LIST, DETAIL, { stackBelow: 90, ratio: 0.4 })));
    expect(withDashboardRatio(set, undefined)).toStrictEqual(layout);
  });

  it('returns a pane root, and a tree with that ratio, as it is', () => {
    const alone = dashboardOf(LIST);
    const split = dashboardOf(column(LIST, DETAIL, { ratio: 0.4 }));

    expect(withDashboardRatio(alone, 0.4)).toBe(alone);
    expect(withDashboardRatio(split, 0.4)).toBe(split);
  });
});

describe('the saved ratio', () => {
  const SAVED = { dashboardSplit: 0.25, dashboardStackedSplit: 0.75, theme: 'mine' };

  it.each([
    { name: 'a row', dashboard: row(LIST, DETAIL), key: 'dashboardSplit', loaded: 0.25, share: 0.625 },
    { name: 'a swapped row', dashboard: row(DETAIL, LIST), key: 'dashboardSplit', loaded: 0.75, share: 0.375 },
    { name: 'a column', dashboard: column(LIST, DETAIL), key: 'dashboardStackedSplit', loaded: 0.75, share: 0.625 },
    {
      name: 'a swapped column',
      dashboard: column(DETAIL, LIST),
      key: 'dashboardStackedSplit',
      loaded: 0.25,
      share: 0.375,
    },
  ])('is the share of the list in $name, under $key', ({ dashboard, key, loaded, share }) => {
    const { file, preferences } = savedPreferences();
    const layout = dashboardOf(dashboard);
    expect(ratioOf(withSavedRatio(layout, preferences))).toBe(loaded);

    saveDashboardRatio(withDashboardRatio(layout, 0.625), layout, preferences);

    expect(parseYaml(fs.readFileSync(file, 'utf8'))).toEqual({ ...SAVED, [key]: share });
    expect(ratioOf(withSavedRatio(layout, preferences))).toBe(0.625);

    saveDashboardRatio(layout, layout, preferences);

    const { [key as keyof typeof SAVED]: _removed, ...others } = SAVED;
    expect(parseYaml(fs.readFileSync(file, 'utf8'))).toEqual(others);
    expect(withSavedRatio(layout, preferences)).toBe(layout);
  });

  it('wins over a ratio in the tree, until the divider is back at it', () => {
    const { file, preferences } = savedPreferences();
    const layout = dashboardOf(column(LIST, DETAIL, { ratio: 0.6 }));

    const loaded = withSavedRatio(layout, preferences);
    expect(ratioOf(loaded)).toBe(0.75);

    saveDashboardRatio(withDashboardRatio(loaded, 0.6), layout, preferences);

    expect(parseYaml(fs.readFileSync(file, 'utf8'))).toEqual({ dashboardSplit: 0.25, theme: 'mine' });
    expect(withSavedRatio(layout, preferences)).toBe(layout);
  });

  it('is neither read nor written for a pane root', () => {
    const { preferences } = savedPreferences();
    const layout = dashboardOf(LIST);

    saveDashboardRatio(layout, layout, preferences);

    expect(withSavedRatio(layout, preferences)).toBe(layout);
    expect(preferences.load()).toEqual({ dashboardSplit: 0.25, dashboardStackedSplit: 0.75 });
  });
});
