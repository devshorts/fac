import { describe, expect, it } from 'vitest';

import type { LayoutNode } from './layout/layout-schema.js';
import type { OverviewCard } from './task-view/overview-card-specs.js';

import { column, DEFAULT_TABS, pane, row } from '../testing/layout-trees.js';
import { requiredValue } from '../testing/required-value.js';
import { overviewCardWidths, type OverviewLayout, overviewLayout, type OverviewSpace } from './overview-layout.js';
import { type Box, panelTop, taskPanelBox } from './screen-layout.js';
import { perCard } from './task-view/overview-card-specs.js';
import { INITIAL_VIEW } from './task-view/task-view-state.js';
import { shownCards } from './task-view/task-view-tabs.js';

const HEADER_ROWS = 3;
const PANEL_TOP = panelTop(HEADER_ROWS);
const SENT_BACK_COMPACT = ['sentBack'] as const;
const { node: DEFAULT_NODE, cards: CARDS } = requiredValue(shownCards(DEFAULT_TABS, INITIAL_VIEW), 'default cards');

function panelOf(width: number, height: number): Box {
  return { x: 0, y: PANEL_TOP, width, height };
}

function spaceAt(columns: number, rows: number, options: Partial<OverviewSpace> = {}): OverviewSpace {
  return {
    node: DEFAULT_NODE,
    panel: taskPanelBox({ columns, rows }, HEADER_ROWS),
    notice: false,
    compact: [],
    ...options,
  };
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

/** The cards drawn, grouped by their left edge. */
function columnsOf({ boxes }: OverviewLayout): string[][] {
  const lefts = [...new Set(Object.values(boxes).map(box => box.x))];

  return lefts.map(left => Object.entries(boxes).flatMap(([card, box]) => (box.x === left ? [card] : [])));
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
      expect(columnsOf(layoutOf(spaceAt(columns, rows, { notice })))).toHaveLength(arranged);
    }
  );

  it.each([
    { columns: 80, rows: 24 },
    { columns: 100, rows: 24 },
    { columns: 120, rows: 40 },
    { columns: 200, rows: 60 },
  ])('fills the panel exactly at $columns x $rows, whichever card is shown', ({ columns, rows }) => {
    const spaces = [false, true].flatMap(notice =>
      [[], SENT_BACK_COMPACT].map(compact => spaceAt(columns, rows, { notice, compact }))
    );

    for (const space of spaces) {
      for (const shown of CARDS) {
        const layout = layoutOf(space, { shown, wants: perCard(() => 30) });
        const hintRows = layout.hidden.length > 0 ? 1 : 0;
        const ends = columnsOf(layout).map(cards => bottom(layout.boxes[cards.at(-1) as OverviewCard]));

        expect(layout.boxes[shown]).toBeDefined();
        expect(new Set(ends)).toEqual(new Set([PANEL_TOP + space.panel.height - hintRows]));
      }
    }
  });

  it('splits the columns 3:2, each card under the one before it', () => {
    const layout = layoutOf(spaceAt(100, 40));
    const { boxes, hidden } = layout;

    expect(columnsOf(layout)).toEqual([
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
    const { boxes, noticeRows } = layoutOf(spaceAt(100, 40, { notice: true }));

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

    expect(Object.keys(layout.boxes)).toEqual(expected.page);
    expect(layout.hidden).toEqual(expected.hidden);
  });

  it('gives Stage times eight body rows on the first page at 80x24', () => {
    expect(heights(layoutOf(spaceAt(80, 24), { wants: perCard(() => 20) }))).toEqual({ stageTimes: 11, sentBack: 5 });
  });

  it('draws a compact card in one row and gives the rest of its rows to the card that fills', () => {
    const wants = perCard(() => 20);
    const full = heights(layoutOf(spaceAt(120, 40), { wants }));
    const layout = layoutOf(spaceAt(120, 40, { compact: SENT_BACK_COMPACT }), { wants });

    expect(layout.compact).toEqual(['sentBack']);
    expect(layout.boxes.sentBack).toEqual({ x: 0, y: PANEL_TOP + 32, width: 72, height: 1 });
    expect(layout.boxes.stageTimes?.height).toBeGreaterThan(full.stageTimes ?? 0);
  });

  it('puts the cards after a compact one on its page at 80x24 and shows every card on some page', () => {
    const space = spaceAt(80, 24, { compact: SENT_BACK_COMPACT });
    const pages = CARDS.map(shown => Object.keys(layoutOf(space, { shown }).boxes));

    expect(new Set(pages.map(page => page.join(' ')))).toEqual(
      new Set(['stageTimes sentBack now', 'changes links decisions', 'brief'])
    );

    expect(heights(layoutOf(space))).toEqual({ stageTimes: 10, sentBack: 1, now: 5 });
  });

  it('shows every card on one page, with no row for a hint, when a narrow terminal is tall enough', () => {
    const layout = layoutOf(spaceAt(80, 46));

    expect(columnsOf(layout)).toEqual([CARDS]);
    expect(layout.hidden).toEqual([]);
    expect(bottom(layout.boxes.brief)).toBe(PANEL_TOP + 39);
  });

  it('gives a card the whole page when not even that card fits', () => {
    const layout = layoutOf({ ...spaceAt(80, 24), panel: panelOf(80, 5) }, { shown: 'now' });

    expect(layout.boxes).toEqual({ now: { x: 0, y: PANEL_TOP, width: 80, height: 4 } });
  });
});

describe('overviewLayout over another tree', () => {
  const ROW_ON_TOP = column(row(pane('now'), pane('links')), pane('decisions'));
  const UNEVEN = column(pane('now'), pane('links'), { ratio: 0.7 });

  function boxesOf(node: LayoutNode, size: { width: number; height: number }): OverviewLayout['boxes'] {
    return layoutOf({ panel: panelOf(size.width, size.height), node, notice: false, compact: [] }, { shown: 'now' })
      .boxes;
  }

  it('lays out nested rows and ratio columns', () => {
    expect(boxesOf(ROW_ON_TOP, { width: 81, height: 30 })).toEqual({
      now: { x: 0, y: PANEL_TOP, width: 41, height: 5 },
      links: { x: 41, y: PANEL_TOP, width: 40, height: 5 },
      decisions: { x: 0, y: PANEL_TOP + 5, width: 81, height: 25 },
    });

    expect(boxesOf(UNEVEN, { width: 80, height: 30 })).toEqual({
      now: { x: 0, y: PANEL_TOP, width: 80, height: 21 },
      links: { x: 0, y: PANEL_TOP + 21, width: 80, height: 9 },
    });
  });

  it('keeps the minimum of a card in a ratio column', () => {
    expect(boxesOf(UNEVEN, { width: 80, height: 11 })).toMatchObject({ now: { height: 6 }, links: { height: 5 } });
  });

  it('gives the rows a nested card wants to its whole row', () => {
    const layout = layoutOf(
      { panel: panelOf(81, 30), node: ROW_ON_TOP, notice: false, compact: [] },
      { shown: 'now', wants: { links: 9 } }
    );

    expect(heights(layout)).toEqual({ now: 12, links: 12, decisions: 18 });
  });

  it('fills the panel from the row that holds the card that fills', () => {
    const node = column(row(pane('stage-times'), pane('now')), pane('links'));

    expect(boxesOf(node, { width: 80, height: 30 })).toMatchObject({
      stageTimes: { height: 25 },
      now: { height: 25 },
      links: { height: 5 },
    });
  });

  it('puts a row that is too narrow in one column, in tree order', () => {
    expect(boxesOf(ROW_ON_TOP, { width: 47, height: 15 })).toEqual({
      now: { x: 0, y: PANEL_TOP, width: 47, height: 5 },
      links: { x: 0, y: PANEL_TOP + 5, width: 47, height: 5 },
      decisions: { x: 0, y: PANEL_TOP + 10, width: 47, height: 5 },
    });
  });

  it('shows pages of one full-width column when the rows do not fit', () => {
    const layout = layoutOf(
      { panel: panelOf(81, 9), node: ROW_ON_TOP, notice: false, compact: [] },
      { shown: 'links' }
    );

    expect(layout.boxes).toEqual({ links: { x: 0, y: PANEL_TOP, width: 81, height: 8 } });
    expect(layout.hidden).toEqual(['decisions', 'now']);
    expect(Object.keys(boxesOf(UNEVEN, { width: 80, height: 9 }))).toEqual(['now']);
  });
});

describe('overviewLayout in a part of the panel', () => {
  it('starts the cards at the corner of their pane, on a page too', () => {
    const panel = { x: 60, y: 20, width: 60, height: 12 };
    const space = { panel, node: row(pane('now'), pane('links')), notice: false, compact: [] };
    const paged = { ...space, node: column(pane('now'), column(pane('links'), pane('decisions'))) };

    expect(layoutOf(space, { shown: 'now' }).boxes).toEqual({
      now: { ...panel, width: 30 },
      links: { ...panel, x: 90, width: 30 },
    });

    expect(layoutOf(paged, { shown: 'decisions' }).boxes).toEqual({ decisions: { ...panel, height: 11 } });
  });
});

describe('overviewCardWidths', () => {
  it.each([spaceAt(80, 24), spaceAt(100, 24), spaceAt(101, 40), spaceAt(200, 60, { notice: true })])(
    'matches the text columns of every box at $panel.width x $panel.height',
    space => {
      const widths = overviewCardWidths(space);

      for (const shown of CARDS) {
        expect(layoutOf(space, { shown }).boxes[shown]?.width).toBe(widths[shown] + 4);
      }
    }
  );
});
