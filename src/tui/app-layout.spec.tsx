import { afterEach, describe, expect, it } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';
import type { TerminalSize } from './screen-layout.js';

import { taskView } from '../testing/fake-factory-app.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';
import { PALETTE } from '../views/palette.js';
import { OVERVIEW_CARD_SPECS } from './task-view/overview-card-specs.js';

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

describe('Overview layout', () => {
  const TITLES = OVERVIEW_CARD_SPECS.map(({ title }) => title);

  it.each(
    [{ columns: 80, rows: 24 }, { columns: 100, rows: 24 }, ...SIZES.slice(1)].flatMap(size => [
      { ...size, boardsUnpublished: false },
      { ...size, boardsUnpublished: true },
    ])
  )(
    'shows each card while it has focus at $columns x $rows, unpublished boards $boardsUnpublished',
    async ({ boardsUnpublished, ...size }) => {
      const h = harness([taskView('T-001', { status: 'awaiting_gate', stage: 'design', boardsUnpublished })], size);
      await h.start();
      await h.press(KEYS.enter, KEYS.down);

      for (const title of TITLES) {
        const y = rowOfHeading(h, title);
        const x = h.frame().split('\n')[y]?.indexOf(`│ ${title}`) ?? 0;

        expect(h.styledFrame().styleAt(y, x).fg).toBe(PALETTE.cyan);
        expect(frameFit(h, size.columns)).toEqual({ rows: size.rows, tooWide: [] });
        await h.press(KEYS.tab);
      }
    }
  );

  it('shows every card at once at 120x40', async () => {
    const h = harness([taskView('T-001', { status: 'running' })], { columns: 120, rows: 40 });
    await h.start();
    await h.press(KEYS.enter);

    expect(TITLES.filter(title => rowOfHeading(h, title) < 0)).toEqual([]);
    expect(h.frame()).not.toContain('more cards:');
  });

  it('returns to the first page on esc', async () => {
    const h = harness([taskView('T-001', { status: 'running' })], { columns: 80, rows: 24 });
    await h.start();
    await h.press(KEYS.enter, KEYS.down, KEYS.tab, KEYS.tab);
    expect(h.frame()).toContain('4 more cards: Decisions, Brief, Stage times, Why it went back');

    await h.press(KEYS.esc);

    expect(rowOfHeading(h, 'Stage times')).toBeGreaterThan(0);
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
    expect(h.frame().split('\n')[rowOfHeading(h, 'Stage times')]?.indexOf('│ Now')).toBeGreaterThan(0);

    await h.resize({ columns: 80, rows: 24 });
    expect(frameFit(h, 80)).toEqual({ rows: 24, tooWide: [] });
    expect(rowOfHeading(h, 'Why it went back')).toBeGreaterThan(rowOfHeading(h, 'Stage times'));
    expect(h.frame()).toContain('5 more cards: Now, Changes, Links, Decisions, Brief');
  });
});
