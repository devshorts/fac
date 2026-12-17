import { describe, expect, it } from 'vitest';

import type { OverviewCards } from './overview-cards.js';
import type { ViewState } from './task-view-state.js';

import { plainLine } from '../text/styled-text.js';
import { type OverviewCard, perCard } from './overview-card-specs.js';
import { overviewWindows } from './overview-windows.js';
import { FOLLOW, INITIAL_VIEW } from './task-view-state.js';

const ROWS = 4;

function numbered(count: number) {
  return Array.from({ length: count }, (_, index) => plainLine(`line ${index + 1}`));
}

function windowsOf(
  bodies: Partial<OverviewCards>,
  view: { columns?: number; link?: number; cardScroll?: Partial<ViewState['cardScroll']> } = {}
) {
  return overviewWindows(
    { ...perCard(() => ({ lines: numbered(1) })), ...bodies },
    {
      rows: perCard(() => ROWS),
      widths: perCard(() => view.columns ?? 60),
      state: { link: view.link ?? 0, cardScroll: { ...INITIAL_VIEW.cardScroll, ...view.cardScroll } },
    }
  );
}

/** The first line and the heading of `brief`, a card with no rule of its own. */
function plainCard(...args: Parameters<typeof windowsOf>) {
  return windowsOf(...args).cards.brief;
}

describe('overviewWindows', () => {
  it.each([
    { lines: 4, subtitle: undefined },
    { lines: 5, subtitle: '1 more line' },
    { lines: 9, subtitle: '5 more lines' },
  ])('counts the lines below in the heading: $lines lines in four rows', ({ lines, subtitle }) => {
    const body = numbered(lines);

    expect(plainCard({ brief: { lines: body } })).toEqual({ lines: body, scroll: 0, subtitle });
  });

  it('puts the count after the subtitle of the card, and drops it at the end', () => {
    const brief = { lines: numbered(6), subtitle: 'cost -' };

    expect(plainCard({ brief }, { cardScroll: { brief: 1 } }).subtitle).toBe('cost -  1 more line');
    expect(plainCard({ brief }, { cardScroll: { brief: FOLLOW } })).toMatchObject({ scroll: 2, subtitle: 'cost -' });
  });

  it.each([
    { columns: 30, subtitle: 'aaaa, bbbb  1 more line' },
    { columns: 29, subtitle: 'aaaa  1 more line' },
    { columns: 24, subtitle: 'aaaa  1 more line' },
    { columns: 23, subtitle: '1 more line' },
    { columns: 18, subtitle: '1 more line' },
  ])('shortens the subtitle before the count of hidden lines at $columns columns', ({ columns, subtitle }) => {
    const brief = { lines: numbered(5), subtitle: 'aaaa, bbbb', shorterSubtitles: ['aaaa', ''] };

    expect(plainCard({ brief }, { columns }).subtitle).toBe(subtitle);
  });

  it('keeps a subtitle that has no shorter form', () => {
    const brief = { lines: numbered(5), subtitle: 'cost -' };

    expect(plainCard({ brief }, { columns: 18 }).subtitle).toBe('cost -  1 more line');
  });

  it('starts every card that follows new lines at its end, and the others at the top', () => {
    const { cards } = windowsOf(perCard(() => ({ lines: numbered(10) })));

    const atEnd = (Object.keys(cards) as OverviewCard[]).filter(card => cards[card].scroll === 10 - ROWS);

    expect(atEnd).toEqual(['decisions']);
    expect(cards.brief.scroll).toBe(0);
  });

  it.each([
    { name: 'shows the last row to keep in view at the bottom', range: { first: 6, last: 7 }, scroll: 4 },
    { name: 'stays at the top when the rows show there', range: { first: 1, last: 3 }, scroll: 0 },
    { name: 'starts at the first row when the rows do not fit', range: { first: 2, last: 8 }, scroll: 2 },
  ])('$name', ({ range, scroll }) => {
    const brief = { lines: numbered(12), keepVisible: range };

    expect(plainCard({ brief }).scroll).toBe(scroll);
    expect(plainCard({ brief }, { cardScroll: { brief: 3 } }).scroll).toBe(3);
  });

  it('keeps the selected link in view, whatever the scroll of the card', () => {
    const links = { lines: numbered(12), selectableRows: [0, 11] };

    expect(windowsOf({ links }, { link: 1 }).cards.links.scroll).toBe(12 - ROWS);
    expect(windowsOf({ links }, { link: 9, cardScroll: { links: 0 } }).cards.links.scroll).toBe(12 - ROWS);
  });

  it('scrolls a card without links by its own offset, clamped', () => {
    const links = { lines: numbered(12), selectableRows: [] };

    expect(windowsOf({ links }, { cardScroll: { links: 2 } }).cards.links.scroll).toBe(2);
    expect(windowsOf({ links }, { cardScroll: { links: 50 } }).cards.links.scroll).toBe(12 - ROWS);
  });

  it('reports the line count, the visible rows and the first line of every card', () => {
    const { cardSizes } = windowsOf({ decisions: { lines: numbered(9) } });

    expect(cardSizes).toEqual({
      ...perCard(() => ({ lineCount: 1, viewport: ROWS, scroll: 0 })),
      decisions: { lineCount: 9, viewport: ROWS, scroll: 5 },
    });
  });
});
