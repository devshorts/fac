import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, onTestFinished } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';

import { taskView } from '../testing/fake-factory-app.js';
import { KEYS, sgrReport, TuiHarness, type TuiHarnessOptions } from '../testing/tui-harness.js';
import { PALETTE } from '../views/palette.js';
import {
  DASHBOARD_DETAIL_MIN_ROWS,
  DASHBOARD_LIST_MIN_ROWS,
  SPLIT_STEP_ROWS,
  type TerminalSize,
} from './screen-layout.js';
import { FileUiPreferences } from './ui-preferences.js';

const SIZE: TerminalSize = { columns: 160, rows: 40 };
/** Rows the panes share: 40 without the repo line, the web line, the status row and the footer. */
const BODY_ROWS = 36;
/** The list's bottom border row with the default split: round(36 * 0.4) - 1. */
const DEFAULT_BORDER = 13;
const BORDER_COLUMN = 5;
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

/** Row of the list card's bottom border. */
function listBorder(h: TuiHarness): number {
  return h
    .frame()
    .split('\n')
    .findIndex(row => row.startsWith('╰'));
}

async function dragDivider(h: TuiHarness, toY: number): Promise<void> {
  await h.mouseDown({ x: BORDER_COLUMN, y: listBorder(h) });
  await h.drag({ x: BORDER_COLUMN, y: toY });
  await h.release({ x: BORDER_COLUMN, y: toY });
}

function savedSplit(h: TuiHarness): number | undefined {
  return new FileUiPreferences(h.uiPreferencesFile).load().dashboardStackedSplit;
}

describe('dragging the dashboard divider', () => {
  it('shortens the list by the distance dragged', async () => {
    const h = await started();
    expect(listBorder(h)).toBe(DEFAULT_BORDER);

    await dragDivider(h, DEFAULT_BORDER - 5);

    expect(listBorder(h)).toBe(DEFAULT_BORDER - 5);
  });

  it('keeps the grab offset when the press lands on the detail side of the divider', async () => {
    const h = await started();

    await h.mouseDown({ x: BORDER_COLUMN, y: DEFAULT_BORDER + 1 });
    await h.drag({ x: BORDER_COLUMN, y: DEFAULT_BORDER + 7 });
    await h.release({ x: BORDER_COLUMN, y: DEFAULT_BORDER + 7 });

    expect(listBorder(h)).toBe(DEFAULT_BORDER + 6);
  });

  it.each([
    { name: 'the list minimum', toY: 0, border: DASHBOARD_LIST_MIN_ROWS - 1 },
    { name: 'the detail minimum', toY: SIZE.rows - 1, border: BODY_ROWS - DASHBOARD_DETAIL_MIN_ROWS - 1 },
  ])('stops at $name', async ({ toY, border }) => {
    const h = await started();

    await dragDivider(h, toY);

    expect(listBorder(h)).toBe(border);
  });

  it('does nothing while mouse mode is off', async () => {
    const h = await started();
    await h.press('M');

    await dragDivider(h, DEFAULT_BORDER - 5);

    expect(listBorder(h)).toBe(DEFAULT_BORDER);
  });

  it('moves on a motion report read in the same chunk as the press', async () => {
    const h = await started();

    const press = sgrReport(0, { x: BORDER_COLUMN, y: DEFAULT_BORDER }, 'M');
    const motion = sgrReport(32, { x: BORDER_COLUMN, y: DEFAULT_BORDER - 4 }, 'M');

    await h.press(press + motion);
    await h.release({ x: BORDER_COLUMN, y: DEFAULT_BORDER - 4 });

    expect(listBorder(h)).toBe(DEFAULT_BORDER - 4);
  });

  it('lets go of the divider when the help overlay opens over a grab', async () => {
    const h = await started();

    await h.mouseDown({ x: BORDER_COLUMN, y: DEFAULT_BORDER });
    await h.press('?', KEYS.esc, '>');

    expect(savedSplit(h)).toBe((DEFAULT_BORDER + 1 + SPLIT_STEP_ROWS) / BODY_ROWS);
  });

  it('highlights the divider only while it is grabbed', async () => {
    const h = await started();
    const borderColor = () => h.styledFrame().styleAt(listBorder(h), BORDER_COLUMN).fg;
    expect(borderColor()).toBe(PALETTE.border);

    await h.mouseDown({ x: BORDER_COLUMN, y: DEFAULT_BORDER });
    await h.drag({ x: BORDER_COLUMN, y: DEFAULT_BORDER - 4 });
    expect(borderColor()).toBe(PALETTE.dim);
    expect(h.styledFrame().styleAt(listBorder(h) + 1, BORDER_COLUMN).fg).toBe(PALETTE.dim);

    await h.release({ x: BORDER_COLUMN, y: DEFAULT_BORDER - 4 });
    expect(borderColor()).toBe(PALETTE.border);
  });
});

describe('divider keys', () => {
  it('> moves the divider down, < moves it up and = restores the default', async () => {
    const h = await started();

    await h.press('>');
    expect(listBorder(h)).toBe(DEFAULT_BORDER + SPLIT_STEP_ROWS);

    await h.press('<', '<');
    expect(listBorder(h)).toBe(DEFAULT_BORDER - SPLIT_STEP_ROWS);

    await h.press('=');
    expect(listBorder(h)).toBe(DEFAULT_BORDER);
  });

  it('says to make the terminal taller when only the list shows', async () => {
    const h = await started({ size: { columns: 160, rows: 23 } });

    await h.press('>');

    expect(h.statusRow()).toContain('Make the terminal at least 24 rows tall to show the detail pane.');
  });
});

describe('split persistence', () => {
  it('saves the ratio when a drag ends and after a key, and a new TUI starts at it', async () => {
    const h = await started();

    await dragDivider(h, DEFAULT_BORDER - 5);
    expect(savedSplit(h)).toBe((DEFAULT_BORDER - 4) / BODY_ROWS);

    await h.press('>');
    expect(savedSplit(h)).toBe((DEFAULT_BORDER - 4 + SPLIT_STEP_ROWS) / BODY_ROWS);

    const next = await started({ uiPreferencesFile: h.uiPreferencesFile });
    expect(listBorder(next)).toBe(DEFAULT_BORDER - 5 + SPLIT_STEP_ROWS);
  });

  it('leaves the saved side-by-side ratio as it was', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-split-'));
    const uiPreferencesFile = path.join(dir, 'ui.yml');

    onTestFinished(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });

    new FileUiPreferences(uiPreferencesFile).save({ dashboardSplit: 0.3 });
    const h = await started({ uiPreferencesFile });
    expect(listBorder(h)).toBe(DEFAULT_BORDER);

    await dragDivider(h, 9);

    expect(new FileUiPreferences(uiPreferencesFile).load()).toEqual({
      dashboardSplit: 0.3,
      dashboardStackedSplit: 10 / BODY_ROWS,
    });

    const next = await started({ uiPreferencesFile });
    expect(listBorder(next)).toBe(9);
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

    await h.waitFor(frame => /ENOTDIR|EEXIST/.test(frame));
    expect(listBorder(h)).toBe(DEFAULT_BORDER + SPLIT_STEP_ROWS);
  });
});

describe('split on resize', () => {
  it('keeps the ratio when the terminal grows', async () => {
    const h = await started();
    await dragDivider(h, 19);
    expect(listBorder(h)).toBe(19);

    await h.resize({ columns: 160, rows: 60 });

    expect(listBorder(h)).toBe(Math.round((56 * 20) / BODY_ROWS) - 1);
  });

  it('lets go of the divider when the terminal gets too short for the detail', async () => {
    const h = await started();
    await h.mouseDown({ x: BORDER_COLUMN, y: DEFAULT_BORDER });

    await h.resize({ columns: 160, rows: 6 });
    await h.drag({ x: BORDER_COLUMN, y: 2 });
    await h.resize(SIZE);

    expect(listBorder(h)).toBe(DEFAULT_BORDER);
    expect(savedSplit(h)).toBeUndefined();
  });
});
