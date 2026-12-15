import { afterEach, describe, expect, it } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';
import type { TerminalSize } from './screen-layout.js';

import { taskView } from '../testing/fake-factory-app.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';

const harnesses: TuiHarness[] = [];

function harness(views: TaskView[], size: TerminalSize): TuiHarness {
  const h = TuiHarness.create(views, { size });
  harnesses.push(h);

  return h;
}

afterEach(() => {
  harnesses.splice(0).forEach(h => {
    h.dispose();
  });
});

/** The frame's row count, and the rows too wide for `columns`. */
function frameFit(h: TuiHarness, columns: number): { rows: number; tooWide: string[] } {
  const rows = h.frame().split('\n');

  return { rows: rows.length, tooWide: rows.filter(row => row.length > columns) };
}

/** Rows holding a top-left round corner. */
function topBorderRows(frame: string): number[] {
  return frame.split('\n').flatMap((row, index) => (row.includes('╭') ? [index] : []));
}

function rowOfHeading(h: TuiHarness, heading: string): number {
  return h
    .frame()
    .split('\n')
    .findIndex(row => row.includes(`│ ${heading}`));
}

const SIZES: readonly TerminalSize[] = [
  { columns: 80, rows: 24 },
  { columns: 120, rows: 40 },
  { columns: 200, rows: 60 },
];

describe('dashboard layout', () => {
  it.each(SIZES)('fills $columns x $rows exactly', async size => {
    const h = harness([taskView('T-001', { status: 'running' }), taskView('T-002', { status: 'paused' })], size);
    await h.start();

    expect(frameFit(h, size.columns)).toEqual({ rows: size.rows, tooWide: [] });
  });

  it('puts the list and the detail side by side at 120 columns and stacks them at 80', async () => {
    const wide = harness([taskView('T-001', { status: 'running' })], { columns: 120, rows: 40 });
    await wide.start();
    const narrow = harness([taskView('T-001', { status: 'running' })], { columns: 80, rows: 24 });
    await narrow.start();

    expect(topBorderRows(wide.frame())).toHaveLength(1);
    expect(wide.frame().split('\n')[0]?.match(/╭/g)).toHaveLength(2);
    expect(topBorderRows(narrow.frame())).toHaveLength(2);
  });

  it('keeps the selected task visible in a long list at 80x24', async () => {
    const views = Array.from({ length: 30 }, (_, index) =>
      taskView(`T-${String(index + 1).padStart(3, '0')}`, { status: 'paused' })
    );

    const size = { columns: 80, rows: 24 };
    const h = harness(views, size);
    await h.start();

    await h.press(...Array.from({ length: 25 }, () => 'j'));

    expect(h.frame()).toContain('T-026  -       paused');
    expect(h.frame()).not.toContain('T-001  -       paused');
    expect(frameFit(h, size.columns)).toEqual({ rows: size.rows, tooWide: [] });
  });
});

describe('resize', () => {
  it('re-lays out the dashboard and the task view on every resize', async () => {
    const h = harness([taskView('T-001', { status: 'running' })], { columns: 200, rows: 60 });
    h.writeTaskFile('T-001', 'brief.md', '# Brief\n\nBody.\n');
    await h.start();
    expect(frameFit(h, 200)).toEqual({ rows: 60, tooWide: [] });

    await h.resize({ columns: 80, rows: 24 });
    expect(frameFit(h, 80)).toEqual({ rows: 24, tooWide: [] });
    expect(topBorderRows(h.frame())).toHaveLength(2);

    await h.press(KEYS.enter);
    await h.resize({ columns: 120, rows: 40 });
    expect(frameFit(h, 120)).toEqual({ rows: 40, tooWide: [] });
    expect(rowOfHeading(h, 'Brief')).toBe(rowOfHeading(h, 'Artifacts'));
    expect(h.frame().split('\n')[rowOfHeading(h, 'Brief')]?.indexOf('│ Artifacts')).toBeGreaterThan(0);

    await h.resize({ columns: 80, rows: 24 });
    expect(frameFit(h, 80)).toEqual({ rows: 24, tooWide: [] });
    expect(rowOfHeading(h, 'Artifacts')).toBeGreaterThan(rowOfHeading(h, 'Brief'));
  });
});
