import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';

import type { LayoutNode, UiLayout } from './layout/layout-schema.js';

import { GateFixture } from '../testing/gate-fixture.js';
import { atGate } from '../testing/gate-screen.js';
import { column, pane, row } from '../testing/layout-trees.js';
import { TuiHarness, type TuiHarnessOptions } from '../testing/tui-harness.js';
import { PALETTE } from '../views/palette.js';
import { DEFAULT_LAYOUT } from './layout/default-layout.js';
import { FileUiPreferences } from './ui-preferences.js';

const LIST = pane('task-list');
const DETAIL = pane('task-detail');
const SIZE = { columns: 160, rows: 40 };
/** Left column of the list right of the detail, at the default split of 160 columns: round(160 * 0.55). */
const LIST_LEFT = 88;
/** A row of both panes that holds text in neither border. */
const MIDDLE_ROW = 20;
/** More detail lines than any size here shows. */
const LONG_GATE = GateFixture.fourByFour('plan');

function dashboardOf(dashboard: LayoutNode): UiLayout {
  return { ...DEFAULT_LAYOUT, dashboard };
}

async function started(dashboard: LayoutNode, options: TuiHarnessOptions = {}): Promise<TuiHarness> {
  const views = [atGate('T-001', LONG_GATE), atGate('T-002', LONG_GATE)];

  const h = TuiHarness.create(views, {
    size: SIZE,
    layout: dashboardOf(dashboard),
    ...options,
  });

  onTestFinished(() => {
    h.dispose();
  });

  h.writeTaskFile('T-002', 'gate.json', JSON.stringify(LONG_GATE));
  await h.start();

  return h;
}

/** A ui.yml in its own directory, removed when the test ends. */
function preferencesFile(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-dashboard-tree-'));

  onTestFinished(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  return path.join(dir, 'ui.yml');
}

function frameRows(h: TuiHarness): string[] {
  return h.frame().split('\n');
}

/** Left column of the pane right of the divider. */
function secondPaneLeft(h: TuiHarness): number {
  return frameRows(h)[0]?.lastIndexOf('╭') ?? -1;
}

/** Rows where a pane's top border starts at the left edge. */
function topBorders(h: TuiHarness): number[] {
  return frameRows(h).flatMap((text, index) => (text.startsWith('╭') ? [index] : []));
}

/** The start of a row of a detail pane at the left edge, without its border. */
function detailText(h: TuiHarness, y: number): string | undefined {
  return frameRows(h)[y]?.slice(2, 60).trimEnd();
}

describe('a dashboard drawn from another tree', () => {
  it('draws the list on the right', async () => {
    const h = await started(row(DETAIL, LIST), { size: { columns: 160, rows: 16 } });
    expect(secondPaneLeft(h)).toBe(LIST_LEFT);
    expect(h.selectedTaskId()).toBe('T-001');

    await h.click({ x: LIST_LEFT + 10, y: h.cellOf('T-002').y });
    expect(h.selectedTaskId()).toBe('T-002');

    await h.wheel('up', { x: 10, y: 5 });
    const before = detailText(h, 1);
    await h.wheel('down', { x: 10, y: 5 });

    expect(h.selectedTaskId()).toBe('T-002');
    expect(detailText(h, 1)).not.toBe(before);
    expect(frameRows(h)).toHaveLength(16);
    expect(Math.max(...frameRows(h).map(text => text.length))).toBe(160);
  });

  it('drags and nudges a side-by-side divider', async () => {
    const h = await started(row(DETAIL, LIST));

    const borderColors = () =>
      [-1, 0].map(offset => h.styledFrame().styleAt(MIDDLE_ROW, secondPaneLeft(h) + offset).fg);

    expect(borderColors()).toEqual([PALETTE.border, PALETTE.border]);

    await h.mouseDown({ x: LIST_LEFT, y: MIDDLE_ROW });
    await h.drag({ x: LIST_LEFT - 10, y: MIDDLE_ROW + 3 });
    expect(secondPaneLeft(h)).toBe(LIST_LEFT - 10);
    expect(borderColors()).toEqual([PALETTE.dim, PALETTE.dim]);

    await h.release({ x: LIST_LEFT - 10, y: MIDDLE_ROW + 3 });
    expect(borderColors()).toEqual([PALETTE.border, PALETTE.border]);

    await h.press('>');
    expect(secondPaneLeft(h)).toBe(LIST_LEFT - 6);

    await h.press('=');
    expect(secondPaneLeft(h)).toBe(LIST_LEFT);
  });

  it.each([
    { name: 'another ratio', dashboard: column(LIST, DETAIL, { ratio: 0.6 }), second: 22 },
    { name: 'a swapped column', dashboard: column(DETAIL, LIST), second: 22 },
  ])('draws $name', async ({ dashboard, second }) => {
    const h = await started(dashboard);
    expect(topBorders(h)).toEqual([0, second]);

    await h.click(h.cellOf('T-002  '));

    expect(h.selectedTaskId()).toBe('T-002');
  });

  it('says to widen the terminal when a row is stacked', async () => {
    const h = await started(row(LIST, DETAIL), { size: { columns: 60, rows: 40 } });
    const before = topBorders(h);
    expect(before).toHaveLength(2);

    await h.press('>');

    expect(h.statusRow()).toContain('Widen the terminal to move the divider.');
    expect(topBorders(h)).toEqual(before);
  });

  it('names the rows a side-by-side detail needs', async () => {
    const h = await started(row(LIST, DETAIL), { size: { columns: 160, rows: 12 } });

    await h.press('>');

    expect(h.statusRow()).toContain('Make the terminal at least 13 rows tall to show the detail pane.');
  });
});

describe('a tree that changes while the TUI runs', () => {
  it('keeps the selection, scroll and drafts when the tree changes', async () => {
    const size = { columns: 160, rows: 24 };
    const h = await started(column(LIST, DETAIL), { size });
    await h.click(h.cellOf('T-002'));
    const topLine = detailText(h, (topBorders(h)[1] ?? 0) + 1);
    await h.press('m');
    await h.type('half a thought');

    // Far enough from the end that the taller pane of the next tree can start at the same line.
    for (let turn = 0; turn < 5; turn += 1) {
      await h.wheel('up', { x: 10, y: 15 });
    }
    const firstLine = detailText(h, (topBorders(h)[1] ?? 0) + 1);
    expect(firstLine).not.toBe('');
    expect(firstLine).not.toBe(topLine);

    await h.setLayout(dashboardOf(row(DETAIL, LIST)));

    expect(h.selectedTaskId()).toBe('T-002');
    expect(secondPaneLeft(h)).toBe(LIST_LEFT);
    expect(detailText(h, 1)).toBe(firstLine);

    await h.type(' goes on');
    expect(h.frame()).toContain('half a thought goes on');
  });

  it('lets go of the divider when the tree changes', async () => {
    const h = await started(row(DETAIL, LIST));
    await h.mouseDown({ x: LIST_LEFT, y: MIDDLE_ROW });

    await h.setLayout(dashboardOf(row(DETAIL, LIST)));
    await h.drag({ x: LIST_LEFT - 10, y: MIDDLE_ROW });
    await h.release({ x: LIST_LEFT - 10, y: MIDDLE_ROW });

    expect(secondPaneLeft(h)).toBe(LIST_LEFT);
    expect(fs.existsSync(h.uiPreferencesFile)).toBe(false);
  });
});

describe('the saved ratio of a side-by-side tree', () => {
  it('starts a side-by-side tree at the saved dashboardSplit', async () => {
    const uiPreferencesFile = preferencesFile();
    new FileUiPreferences(uiPreferencesFile).save({ dashboardSplit: 0.3 });
    const h = await started(row(LIST, DETAIL), { uiPreferencesFile });
    expect(secondPaneLeft(h)).toBe(48);

    await h.mouseDown({ x: 48, y: MIDDLE_ROW });
    await h.drag({ x: 64, y: MIDDLE_ROW });
    await h.release({ x: 64, y: MIDDLE_ROW });
    expect(new FileUiPreferences(uiPreferencesFile).load()).toEqual({ dashboardSplit: 0.4 });

    const next = await started(row(LIST, DETAIL), { uiPreferencesFile });
    expect(secondPaneLeft(next)).toBe(64);
  });

  it('keeps a drag on a tree with its own ratio, and = returns to that ratio', async () => {
    const uiPreferencesFile = preferencesFile();
    const tree = row(LIST, DETAIL, { ratio: 0.6 });
    const h = await started(tree, { uiPreferencesFile });
    expect(secondPaneLeft(h)).toBe(96);

    await h.mouseDown({ x: 96, y: MIDDLE_ROW });
    await h.drag({ x: 64, y: MIDDLE_ROW });
    await h.release({ x: 64, y: MIDDLE_ROW });

    const next = await started(tree, { uiPreferencesFile });
    expect(secondPaneLeft(next)).toBe(64);

    await next.press('=');
    expect(secondPaneLeft(next)).toBe(96);
    expect(new FileUiPreferences(uiPreferencesFile).load()).toEqual({});
  });

  it('writes nothing when = leaves the default as it is', async () => {
    const h = await started(row(LIST, DETAIL));

    await h.press('=');

    expect(fs.existsSync(h.uiPreferencesFile)).toBe(false);
  });
});
