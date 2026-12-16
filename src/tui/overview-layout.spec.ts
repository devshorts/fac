import { describe, expect, it } from 'vitest';

import type { OverviewCard } from './task-view/overview-card-specs.js';

import { overviewCardWidths, type OverviewLayout, overviewLayout, type OverviewSpace } from './overview-layout.js';
import { type Box, PANEL_TOP, VIEW_CHROME_ROWS } from './screen-layout.js';
import { perCard } from './task-view/overview-card-specs.js';
import { OVERVIEW_CARDS } from './task-view/task-view-state.js';

function spaceAt(columns: number, rows: number, notice = false): OverviewSpace {
  return { columns, panelRows: rows - VIEW_CHROME_ROWS, notice };
}

function layoutOf(
  space: OverviewSpace,
  options: { wants?: Partial<Record<OverviewCard, number>>; shown?: OverviewCard } = {}
): OverviewLayout {
  return overviewLayout({
    ...space,
    wants: { ...perCard(() => 2), ...options.wants },
    shown: options.shown ?? 'stageTimes',
  });
}

function heights({ boxes }: OverviewLayout): Partial<Record<OverviewCard, number>> {
  return Object.fromEntries(Object.entries(boxes).map(([card, box]) => [card, box.height]));
}

function bottom(box: Box | undefined): number {
  return box === undefined ? 0 : box.y + box.height;
}

describe('overviewLayout', () => {
  it.each([
    { columns: 99, rows: 60, arranged: 1 },
    { columns: 100, rows: 31, arranged: 1 },
    { columns: 100, rows: 32, arranged: 2 },
    { columns: 100, rows: 32, notice: true, arranged: 1 },
    { columns: 100, rows: 33, notice: true, arranged: 2 },
    { columns: 120, rows: 40, arranged: 2 },
    { columns: 200, rows: 60, arranged: 2 },
  ])(
    'shows $arranged column(s) at $columns x $rows with the notice $notice',
    ({ columns, rows, notice = false, arranged }) => {
      expect(layoutOf(spaceAt(columns, rows, notice)).columns).toHaveLength(arranged);
    }
  );

  it.each([
    { columns: 80, rows: 24 },
    { columns: 100, rows: 24 },
    { columns: 120, rows: 40 },
    { columns: 200, rows: 60 },
  ])('fills the panel exactly at $columns x $rows, whichever card is shown', ({ columns, rows }) => {
    for (const notice of [false, true]) {
      for (const shown of OVERVIEW_CARDS) {
        const layout = layoutOf(spaceAt(columns, rows, notice), { shown, wants: perCard(() => 30) });
        const hintRows = layout.hidden.length > 0 ? 1 : 0;
        const ends = layout.columns.map(cards => bottom(layout.boxes[cards.at(-1) ?? shown]));

        expect(layout.boxes[shown]).toBeDefined();
        expect(new Set(ends)).toEqual(new Set([PANEL_TOP + rows - VIEW_CHROME_ROWS - hintRows]));
      }
    }
  });

  it('splits the columns 3:2, each card under the one before it', () => {
    const { boxes, columns, hidden } = layoutOf(spaceAt(100, 40));

    expect(columns).toEqual([
      ['stageTimes', 'sentBack'],
      ['now', 'changes', 'links', 'decisions', 'brief'],
    ]);

    expect(hidden).toEqual([]);
    expect(boxes.stageTimes).toEqual({ x: 0, y: PANEL_TOP, width: 60, height: 28 });
    expect(boxes.sentBack).toEqual({ x: 0, y: PANEL_TOP + 28, width: 60, height: 5 });
    expect(boxes.now).toEqual({ x: 60, y: PANEL_TOP, width: 40, height: 5 });
    expect(boxes.brief).toEqual({ x: 60, y: PANEL_TOP + 20, width: 40, height: 13 });
  });

  it('starts the cards under the notice', () => {
    const { boxes, noticeRows } = layoutOf(spaceAt(100, 40, true));

    expect(noticeRows).toBe(1);
    expect([boxes.stageTimes?.y, boxes.now?.y]).toEqual([PANEL_TOP + 1, PANEL_TOP + 1]);
  });

  it('gives the card that fills its rows before any other card grows', () => {
    const wants = { stageTimes: 15, sentBack: 30 };

    expect(heights(layoutOf(spaceAt(120, 40), { wants }))).toMatchObject({ stageTimes: 18, sentBack: 15 });
    expect(heights(layoutOf(spaceAt(120, 32), { wants }))).toMatchObject({ stageTimes: 18, sentBack: 7 });

    expect(heights(layoutOf(spaceAt(120, 33), { wants: { stageTimes: 40, sentBack: 30 } }))).toMatchObject({
      stageTimes: 21,
      sentBack: 5,
    });
  });

  it('shares the spare rows one at a time, up to what each card wants, and gives the last card the rest', () => {
    const wants = { now: 3, changes: 5, links: 9, decisions: 1, brief: 2 };

    expect(heights(layoutOf(spaceAt(120, 36), { wants }))).toMatchObject({
      now: 6,
      changes: 7,
      links: 6,
      decisions: 5,
      brief: 5,
    });

    expect(heights(layoutOf(spaceAt(120, 50), { wants }))).toMatchObject({ links: 12, decisions: 5, brief: 12 });
  });

  it.each([
    {
      shown: 'sentBack',
      page: ['stageTimes', 'sentBack'],
      hidden: ['now', 'changes', 'links', 'decisions', 'brief'],
    },
    {
      shown: 'changes',
      page: ['now', 'changes', 'links'],
      hidden: ['decisions', 'brief', 'stageTimes', 'sentBack'],
    },
    {
      shown: 'decisions',
      page: ['decisions', 'brief'],
      hidden: ['stageTimes', 'sentBack', 'now', 'changes', 'links'],
    },
  ] as const)('shows the page of $shown at 80x24 and names the rest from the next card on', expected => {
    const layout = layoutOf(spaceAt(80, 24), { shown: expected.shown });

    expect(layout.columns).toEqual([expected.page]);
    expect(Object.keys(layout.boxes)).toEqual(expected.page);
    expect(layout.hidden).toEqual(expected.hidden);
  });

  it('gives Stage times eight body rows on the first page at 80x24', () => {
    expect(heights(layoutOf(spaceAt(80, 24), { wants: perCard(() => 20) }))).toEqual({ stageTimes: 11, sentBack: 5 });
  });

  it('shows every card on one page, with no row for a hint, when a narrow terminal is tall enough', () => {
    const layout = layoutOf(spaceAt(80, 46));

    expect(layout.columns).toEqual([OVERVIEW_CARDS]);
    expect(layout.hidden).toEqual([]);
    expect(bottom(layout.boxes.brief)).toBe(PANEL_TOP + 39);
  });

  it('gives a card the whole page when not even that card fits', () => {
    const layout = layoutOf({ columns: 80, panelRows: 5, notice: false }, { shown: 'now' });

    expect(layout.boxes).toEqual({ now: { x: 0, y: PANEL_TOP, width: 80, height: 4 } });
  });
});

describe('overviewCardWidths', () => {
  it.each([spaceAt(80, 24), spaceAt(100, 24), spaceAt(101, 40), spaceAt(200, 60, true)])(
    'matches the text columns of every box at $columns x $panelRows',
    space => {
      const widths = overviewCardWidths(space);

      for (const shown of OVERVIEW_CARDS) {
        expect(layoutOf(space, { shown }).boxes[shown]?.width).toBe(widths[shown] + 4);
      }
    }
  );
});
