import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';

import { taskView } from '../testing/fake-factory-app.js';
import { KEYS, sgrReport, TuiHarness, type TuiHarnessOptions } from '../testing/tui-harness.js';
import { PALETTE } from '../views/palette.js';
import { DASHBOARD_SPLIT, SPLIT_STEP_COLUMNS, type TerminalSize } from './screen-layout.js';
import { FileUiPreferences } from './ui-preferences.js';

const SIZE: TerminalSize = { columns: 160, rows: 40 };
/** The list's right border column at 160 columns with the default split: 160 - round(160 * 0.55) - 1. */
const DEFAULT_BORDER = 71;
const BORDER_ROW = 5;
const VIEWS: readonly TaskView[] = [taskView('T-001', { status: 'running' }), taskView('T-002', { status: 'paused' })];

const harnesses: TuiHarness[] = [];

async function started(options: TuiHarnessOptions = {}): Promise<TuiHarness> {
  const h = TuiHarness.create([...VIEWS], { size: SIZE, ...options });
  harnesses.push(h);
  await h.start();

  return h;
}

afterEach(() => {
  harnesses.splice(0).forEach(h => {
    h.dispose();
  });
});

/** Column of the list card's top-right corner on the first frame row. */
function listBorder(h: TuiHarness): number {
  return h.frame().split('\n')[0]?.indexOf('╮') ?? -1;
}

async function dragDivider(h: TuiHarness, toX: number): Promise<void> {
  const from = { x: listBorder(h), y: BORDER_ROW };
  await h.mouseDown(from);
  await h.drag({ x: toX, y: BORDER_ROW });
  await h.release({ x: toX, y: BORDER_ROW });
}

function savedSplit(h: TuiHarness): number | undefined {
  return new FileUiPreferences(h.uiPreferencesFile).load().dashboardSplit;
}

describe('dragging the dashboard divider', () => {
  it('narrows the list by the distance dragged', async () => {
    const h = await started();
    expect(listBorder(h)).toBe(DEFAULT_BORDER);

    await dragDivider(h, DEFAULT_BORDER - 20);

    expect(listBorder(h)).toBe(DEFAULT_BORDER - 20);
  });

  it('keeps the grab offset when the press lands on the detail side of the divider', async () => {
    const h = await started();

    await h.mouseDown({ x: DEFAULT_BORDER + 1, y: BORDER_ROW });
    await h.drag({ x: DEFAULT_BORDER + 11, y: BORDER_ROW });
    await h.release({ x: DEFAULT_BORDER + 11, y: BORDER_ROW });

    expect(listBorder(h)).toBe(DEFAULT_BORDER + 10);
  });

  it.each([
    { name: 'the list minimum', toX: 0, border: DASHBOARD_SPLIT.minFirst - 1 },
    { name: 'the detail minimum', toX: SIZE.columns - 1, border: SIZE.columns - DASHBOARD_SPLIT.minSecond - 1 },
  ])('stops at $name', async ({ toX, border }) => {
    const h = await started();

    await dragDivider(h, toX);

    expect(listBorder(h)).toBe(border);
  });

  it('does nothing while mouse mode is off', async () => {
    const h = await started();
    await h.press('M');

    await dragDivider(h, DEFAULT_BORDER - 20);

    expect(listBorder(h)).toBe(DEFAULT_BORDER);
  });

  it('moves on a motion report read in the same chunk as the press', async () => {
    const h = await started();

    const press = sgrReport(0, { x: DEFAULT_BORDER, y: BORDER_ROW }, 'M');
    const motion = sgrReport(32, { x: DEFAULT_BORDER - 10, y: BORDER_ROW }, 'M');

    await h.press(press + motion);
    await h.release({ x: DEFAULT_BORDER - 10, y: BORDER_ROW });

    expect(listBorder(h)).toBe(DEFAULT_BORDER - 10);
  });

  it('lets go of the divider when the help overlay opens over a grab', async () => {
    const h = await started();

    await h.mouseDown({ x: DEFAULT_BORDER, y: BORDER_ROW });
    await h.press('?', KEYS.esc, '>');

    expect(savedSplit(h)).toBe((DEFAULT_BORDER + 1 + SPLIT_STEP_COLUMNS) / SIZE.columns);
  });

  it('highlights the divider only while it is grabbed', async () => {
    const h = await started();
    const borderColor = () => h.styledFrame().styleAt(BORDER_ROW, listBorder(h)).fg;
    expect(borderColor()).toBe(PALETTE.border);

    await h.mouseDown({ x: DEFAULT_BORDER, y: BORDER_ROW });
    await h.drag({ x: DEFAULT_BORDER - 10, y: BORDER_ROW });
    expect(borderColor()).toBe(PALETTE.dim);
    expect(h.styledFrame().styleAt(BORDER_ROW, listBorder(h) + 1).fg).toBe(PALETTE.dim);

    await h.release({ x: DEFAULT_BORDER - 10, y: BORDER_ROW });
    expect(borderColor()).toBe(PALETTE.border);
  });
});

describe('divider keys', () => {
  it('> widens the list, < narrows it and = restores the default', async () => {
    const h = await started();

    await h.press('>');
    expect(listBorder(h)).toBe(DEFAULT_BORDER + SPLIT_STEP_COLUMNS);

    await h.press('<', '<');
    expect(listBorder(h)).toBe(DEFAULT_BORDER - SPLIT_STEP_COLUMNS);

    await h.press('=');
    expect(listBorder(h)).toBe(DEFAULT_BORDER);
  });

  it('says to widen the terminal when the dashboard is stacked', async () => {
    const h = await started({ size: { columns: 100, rows: 40 } });

    await h.press('>');

    expect(h.frame()).toContain('Widen the terminal to 120 columns to resize the panes.');
  });
});

describe('split persistence', () => {
  it('saves the ratio when a drag ends and after a key, and a new TUI starts at it', async () => {
    const h = await started();

    await dragDivider(h, DEFAULT_BORDER - 20);
    expect(savedSplit(h)).toBe((DEFAULT_BORDER - 19) / SIZE.columns);

    await h.press('>');
    expect(savedSplit(h)).toBe((DEFAULT_BORDER - 19 + SPLIT_STEP_COLUMNS) / SIZE.columns);

    const next = await started({ uiPreferencesFile: h.uiPreferencesFile });
    expect(listBorder(next)).toBe(DEFAULT_BORDER - 20 + SPLIT_STEP_COLUMNS);
  });

  it('clears the saved ratio on =', async () => {
    const h = await started();

    await h.press('>', '=');

    expect(savedSplit(h)).toBeUndefined();
    expect(fs.existsSync(h.uiPreferencesFile)).toBe(true);
  });

  it('says why when the ratio cannot be saved, and keeps the new split', async () => {
    const owner = await started();
    const blocker = path.join(path.dirname(owner.uiPreferencesFile), 'blocker');
    fs.mkdirSync(path.dirname(blocker), { recursive: true });
    fs.writeFileSync(blocker, 'a file, not a directory');
    const h = await started({ uiPreferencesFile: path.join(blocker, 'ui.yml') });

    await h.press('>');

    expect(listBorder(h)).toBe(DEFAULT_BORDER + SPLIT_STEP_COLUMNS);
    expect(h.frame()).toMatch(/ENOTDIR|EEXIST/);
  });
});

describe('split on resize', () => {
  it('keeps the ratio when the terminal widens', async () => {
    const h = await started();
    await dragDivider(h, 79);
    expect(listBorder(h)).toBe(79);

    await h.resize({ columns: 200, rows: 40 });

    expect(listBorder(h)).toBe(99);
  });
});
