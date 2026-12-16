import { afterEach, describe, expect, it } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';
import type { TerminalSize } from './screen-layout.js';

import { taskView } from '../testing/fake-factory-app.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';
import { PALETTE } from '../views/palette.js';
import { OVERVIEW_CARD_SPECS } from './task-view/overview-card-specs.js';

const FAILURE = { stage: 'plan', reason: 'planner verdict FAIL', context: '' };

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

  it.each([80, 120, 200])('stacks the list above the detail at full width at %i columns', async columns => {
    const h = harness([taskView('T-001', { status: 'running' })], { columns, rows: 40 });
    await h.start();

    const rows = h.frame().split('\n');
    const tops = topBorderRows(h.frame());
    const bottoms = rows.flatMap((row, index) => (row.includes('╰') ? [index] : []));

    expect(tops).toEqual([0, 15]);
    expect(bottoms).toEqual([14, 36]);
    expect(tops.map(y => rows[y])).toEqual(tops.map(() => `╭${'─'.repeat(columns - 2)}╮`));
  });

  it('grows the list to hold every running task and the queue heading', async () => {
    const running = Array.from({ length: 16 }, (_, index) =>
      taskView(`T-${String(index + 1).padStart(3, '0')}`, { status: 'running' })
    );

    const queued = taskView('T-017', { status: 'ready', queueRank: 'a0' });
    const h = harness([...running, queued], { columns: 120, rows: 40 });
    await h.start();

    const [, detailTop = 0] = topBorderRows(h.frame());
    const list = h.frame().split('\n').slice(0, detailTop).join('\n');

    expect(running.filter(view => !list.includes(view.task.id))).toEqual([]);
    expect(list).toContain('│ Queue');

    await h.press('/');
    await h.type('T-001');
    expect(topBorderRows(h.frame())).toEqual([0, detailTop]);
  });

  it('shows only the list below 24 rows, where enter opens the task and m asks for more rows', async () => {
    const views = [taskView('T-001', { status: 'blocked' }), taskView('T-002', { status: 'blocked' })];
    const h = harness(views, { columns: 120, rows: 23 });
    await h.start();
    expect(topBorderRows(h.frame())).toEqual([0]);

    await h.press('j', 'm');
    expect(h.selectedTaskId()).toBe('T-002');
    expect(h.statusRow()).toContain('Make the terminal at least 24 rows tall to show the detail pane.');

    await h.press(KEYS.enter);
    expect(h.activeTab()).toBe('Overview');
    expect(h.frame()).toContain('T-002');
  });

  it.each([
    { columns: 80, rows: 24 },
    { columns: 120, rows: 40 },
  ])('keeps the selected task visible in a long list at $columns x $rows', async size => {
    const views = Array.from({ length: 30 }, (_, index) =>
      taskView(`T-${String(index + 1).padStart(3, '0')}`, { status: 'paused' })
    );

    const h = harness(views, size);
    await h.start();

    await h.press(...Array.from({ length: 25 }, () => 'j'));

    expect(h.frame()).toContain('T-026  -       paused');
    expect(h.selectedTaskId()).toBe('T-026');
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
      const gate = { status: 'awaiting_gate', stage: 'design', boardsUnpublished, lastFailure: FAILURE } as const;
      const h = harness([taskView('T-001', gate)], size);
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

  it.each([{ columns: 80, rows: 24 }, ...SIZES.slice(1)])(
    'fits $columns x $rows on every page of a task that was not sent back, and shows every card on one of them',
    async size => {
      const h = harness([taskView('T-001', { status: 'awaiting_gate', stage: 'design' })], size);
      await h.start();
      await h.press(KEYS.enter, KEYS.down);
      const pages: string[] = [];

      while (pages.length < TITLES.length) {
        expect(frameFit(h, size.columns)).toEqual({ rows: size.rows, tooWide: [] });
        pages.push(h.frame());
        await h.press(KEYS.tab);
      }

      const shown = [
        ...TITLES.filter(title => title !== 'Sent back reason').map(title => `│ ${title}`),
        '  Sent back reason: --',
      ];

      expect(shown.filter(text => !pages.some(page => page.includes(text)))).toEqual([]);
    }
  );

  it('shows every card at once at 120x40', async () => {
    const h = harness([taskView('T-001', { status: 'running', lastFailure: FAILURE })], { columns: 120, rows: 40 });
    await h.start();
    await h.press(KEYS.enter);

    expect(TITLES.filter(title => rowOfHeading(h, title) < 0)).toEqual([]);
    expect(h.frame()).not.toContain('more cards:');
  });

  it('returns to the first page on esc', async () => {
    const h = harness([taskView('T-001', { status: 'running', lastFailure: FAILURE })], { columns: 80, rows: 24 });
    await h.start();
    await h.press(KEYS.enter, KEYS.down, KEYS.tab, KEYS.tab);
    expect(h.frame()).toContain('4 more cards: Decisions, Brief, Stage times, Sent back reason');

    await h.press(KEYS.esc);

    expect(rowOfHeading(h, 'Stage times')).toBeGreaterThan(0);
  });
});

describe('resize', () => {
  it('re-lays out the dashboard and the task view on every resize', async () => {
    const h = harness([taskView('T-001', { status: 'running', lastFailure: FAILURE })], { columns: 200, rows: 60 });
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
    expect(rowOfHeading(h, 'Sent back reason')).toBeGreaterThan(rowOfHeading(h, 'Stage times'));
    expect(h.frame()).toContain('5 more cards: Now, Changes, Links, Decisions, Brief');
  });
});
