import { describe, expect, it, onTestFinished } from 'vitest';

import type { LayoutNode, UiLayout } from './layout/layout-schema.js';

import { GateFixture } from '../testing/gate-fixture.js';
import { atGate } from '../testing/gate-screen.js';
import { column, pane, row } from '../testing/layout-trees.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';
import { UiConfigFixture } from '../testing/ui-config-fixture.js';
import { DEFAULT_LAYOUT } from './layout/default-layout.js';

const LIST = pane('task-list');
const DETAIL = pane('task-detail');
const SIZE = { columns: 160, rows: 40 };
/** Left column of the list right of the detail, at the default split of 160 columns: round(160 * 0.55). */
const LIST_LEFT = 88;
const MIDDLE_ROW = 20;
const DETAIL_LEFT_OF_LIST = dashboardOf(row(DETAIL, LIST));

function dashboardOf(dashboard: LayoutNode): UiLayout {
  return { ...DEFAULT_LAYOUT, dashboard };
}

/** App over the saved layout, polling often, with a store of its own as a second process would have. */
async function started(ui: UiConfigFixture): Promise<TuiHarness> {
  const gate = GateFixture.fourByFour('plan');

  const h = TuiHarness.create([atGate('T-001', gate), atGate('T-002', gate)], {
    size: SIZE,
    uiPreferencesFile: ui.uiFile,
    appProps: { pollMs: 20, layouts: ui.source() },
  });

  onTestFinished(() => {
    h.dispose();
  });

  await h.start();

  return h;
}

/** Left column of the pane right of the divider; 0 when the panes are stacked. */
function secondPaneLeft(h: TuiHarness): number {
  return h.frame().split('\n')[0]?.lastIndexOf('╭') ?? -1;
}

/** Rows where a pane's top border starts at the left edge. */
function topBorders(h: TuiHarness): number[] {
  return h
    .frame()
    .split('\n')
    .flatMap((text, index) => (text.startsWith('╭') ? [index] : []));
}

describe('a layout saved while the TUI runs', () => {
  it('shows without a restart and keeps the selection and a typed draft', async () => {
    const ui = UiConfigFixture.create();
    const h = await started(ui);
    await h.click(h.cellOf('T-002'));
    await h.press('m');
    await h.type('half a thought');
    expect(secondPaneLeft(h)).toBe(0);

    ui.store().apply(DETAIL_LEFT_OF_LIST);
    await h.waitForReload();

    expect(secondPaneLeft(h)).toBe(LIST_LEFT);
    expect(h.selectedTaskId()).toBe('T-002');
    await h.type(' goes on');
    expect(h.frame()).toContain('half a thought goes on');
  });

  it('changes the tabs of an open task view', async () => {
    const ui = UiConfigFixture.create();
    const h = await started(ui);
    await h.press(KEYS.enter);
    expect(h.activeTab()).toBe('Overview');

    ui.store().apply({
      ...DEFAULT_LAYOUT,
      taskView: { type: 'tabs', children: [{ label: 'Talk', node: pane('chat') }] },
    });

    await h.waitForReload();

    expect(h.activeTab()).toBe('Talk');
    expect(h.frame()).not.toContain('Overview');
  });

  it('shows a reset of only the divider', async () => {
    const ui = UiConfigFixture.create();
    const h = await started(ui);
    const before = topBorders(h);
    await h.press('>');
    expect(topBorders(h)).not.toEqual(before);

    ui.store().reset();
    await h.waitForReload();

    expect(topBorders(h)).toEqual(before);
  });

  it('keeps hold of the divider through a poll', async () => {
    const ui = UiConfigFixture.create();
    ui.store().apply(DETAIL_LEFT_OF_LIST);
    const h = await started(ui);
    await h.press('>');
    const left = secondPaneLeft(h);

    await h.mouseDown({ x: left, y: MIDDLE_ROW });
    await h.waitForReload();
    await h.drag({ x: left - 20, y: MIDDLE_ROW });
    await h.release({ x: left - 20, y: MIDDLE_ROW });

    expect(secondPaneLeft(h)).toBe(left - 20);
  });
});

describe('an invalid saved layout', () => {
  it.each([
    { name: 'a bad ratio', yaml: `layout: ${JSON.stringify(dashboardOf(column(LIST, DETAIL, { ratio: 7 })))}` },
    { name: 'an unknown widget', yaml: 'layout: {dashboard: {type: pane, widget: clock}}' },
    { name: 'malformed YAML', yaml: 'layout: [' },
  ])('gives way to the last valid layout, or the default, for $name', async ({ yaml }) => {
    const ui = UiConfigFixture.create();
    ui.store().apply(DETAIL_LEFT_OF_LIST);
    ui.writeUi(`${yaml}\n`);

    const h = await started(ui);

    expect(secondPaneLeft(h)).toBe(LIST_LEFT);
    expect(h.statusRow()).toContain('Invalid layout in ui.yml; showing the last valid layout. Run fac layout show.');

    const withoutHistory = await started(UiConfigFixture.with(`${yaml}\n`));

    expect(secondPaneLeft(withoutHistory)).toBe(0);
    expect(withoutHistory.statusRow()).toContain('Invalid layout in ui.yml; showing the default layout.');
  });

  it('keeps the layout on screen when the file breaks, and follows the fix', async () => {
    const ui = UiConfigFixture.create();
    ui.store().apply(DETAIL_LEFT_OF_LIST);
    const h = await started(ui);

    ui.writeUi('layout: [\n');
    await h.waitForReload();

    expect(secondPaneLeft(h)).toBe(LIST_LEFT);
    expect(h.statusRow()).toContain('showing the last valid layout');

    ui.writeUi('');
    await h.waitForReload();

    expect(secondPaneLeft(h)).toBe(0);
  });
});
