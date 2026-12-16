import type { OverviewCard } from './task-view/overview-card-specs.js';

import { type Box, CARD_CHROME_ROWS, innerWidth, PANEL_TOP } from './screen-layout.js';
import { OVERVIEW_CARD_SPECS, perCard } from './task-view/overview-card-specs.js';

/** From this width the Overview cards show in two columns, when their rows fit. */
export const OVERVIEW_TWO_COLUMNS_MIN_COLUMNS = 100;

/** The row under the cards that names those on other pages. */
const HINT_ROWS = 1;

export interface OverviewSpace {
  readonly columns: number;
  readonly panelRows: number;
  /** The boards notice takes the first row. */
  readonly notice: boolean;
}

export interface OverviewLayout {
  readonly noticeRows: 0 | 1;
  /** Two when wide; else one: the page shown. */
  readonly columns: readonly (readonly OverviewCard[])[];
  /** Frame boxes; a card on another page has none. */
  readonly boxes: Readonly<Partial<Record<OverviewCard, Box>>>;
  /** The cards on other pages, from the one that next-card visits after this page. */
  readonly hidden: readonly OverviewCard[];
}

type CardSpec = (typeof OVERVIEW_CARD_SPECS)[number];

/** Cards drawn under each other. */
interface CardColumn {
  readonly x: number;
  readonly width: number;
  readonly cards: readonly CardSpec[];
}

function noticeRows({ notice }: OverviewSpace): 0 | 1 {
  return notice ? 1 : 0;
}

function minRows(cards: readonly CardSpec[]): number {
  return cards.reduce((sum, card) => sum + card.minRows, 0);
}

function cardsIn(column: CardSpec['column']): CardSpec[] {
  return OVERVIEW_CARD_SPECS.filter(card => card.column === column);
}

/** The columns side by side, 3:2; undefined when the terminal is too narrow or too short for them. */
function sideBySide(space: OverviewSpace): CardColumn[] | undefined {
  const { columns, panelRows } = space;
  const left = cardsIn('left');
  const right = cardsIn('right');
  const rows = panelRows - noticeRows(space);
  if (columns < OVERVIEW_TWO_COLUMNS_MIN_COLUMNS || Math.max(minRows(left), minRows(right)) > rows) {
    return undefined;
  }
  const leftWidth = Math.round((columns * 3) / 5);

  return [
    { x: 0, width: leftWidth, cards: left },
    { x: leftWidth, width: columns - leftWidth, cards: right },
  ];
}

/** The cards in focus order, as many on each page as their minimums allow, and at least one. */
function cardPages(rows: number): CardSpec[][] {
  const pages: CardSpec[][] = [];

  for (const card of OVERVIEW_CARD_SPECS) {
    const page = pages.at(-1);
    if (page !== undefined && minRows([...page, card]) <= rows) {
      page.push(card);
    } else {
      pages.push([card]);
    }
  }

  return pages;
}

/** Text columns of each card; known before any card is wrapped. */
export function overviewCardWidths(space: OverviewSpace): Readonly<Record<OverviewCard, number>> {
  const columns = sideBySide(space);

  return perCard(({ id }) => {
    const column = columns?.find(({ cards }) => cards.some(card => card.id === id));

    return innerWidth(column?.width ?? space.columns);
  });
}

/** Rows handed out one at a time, card after card, up to what each card still wants. */
function takeTurns(wanted: readonly number[], rows: number): number[] {
  const turns = wanted.flatMap((count, card) =>
    Array.from({ length: Math.min(count, rows) }, (_, round) => ({ card, round }))
  );

  const given = turns.toSorted((a, b) => a.round - b.round).slice(0, rows);

  return wanted.map((_, card) => given.filter(turn => turn.card === card).length);
}

/** Outer rows of each card; they add up to `rows`. */
function shareRows(
  cards: readonly CardSpec[],
  { rows, wants }: { readonly rows: number; readonly wants: Readonly<Record<OverviewCard, number>> }
): number[] {
  const spare = Math.max(rows - minRows(cards), 0);
  const missing = cards.map(card => Math.max(wants[card.id] + CARD_CHROME_ROWS - card.minRows, 0));
  const first = cards.map((card, index) => (card.fills ? Math.min(missing[index] ?? 0, spare) : 0));
  const firstRows = first.reduce((sum, count) => sum + count, 0);

  const turns = takeTurns(
    cards.map((card, index) => (card.fills ? 0 : (missing[index] ?? 0))),
    spare - firstRows
  );

  const heights = cards.map((card, index) => card.minRows + (first[index] ?? 0) + (turns[index] ?? 0));
  const leftover = rows - heights.reduce((sum, height) => sum + height, 0);
  const filler = cards.find(card => card.fills) ?? cards.at(-1);

  return heights.map((height, index) => (cards[index] === filler ? height + leftover : height));
}

interface OverviewLayoutRequest extends OverviewSpace {
  /** Body rows. */
  readonly wants: Readonly<Record<OverviewCard, number>>;
  /** The focused card, else the first; its page shows. */
  readonly shown: OverviewCard;
}

function columnBoxes(column: CardColumn, rows: number, request: OverviewLayoutRequest): [OverviewCard, Box][] {
  const { x, width, cards } = column;
  const heights = shareRows(cards, { rows, wants: request.wants });
  let y = PANEL_TOP + noticeRows(request);

  return cards.map(({ id }, index) => {
    const height = heights[index] ?? 0;
    const box = { x, y, width, height };
    y += height;

    return [id, box];
  });
}

function shownPage(rows: number, shown: OverviewCard): { cards: readonly CardSpec[]; hidden: OverviewCard[] } {
  const page = cardPages(rows).find(cards => cards.some(({ id }) => id === shown)) ?? [];
  const last = OVERVIEW_CARD_SPECS.findIndex(({ id }) => id === page.at(-1)?.id);
  const rest = [...OVERVIEW_CARD_SPECS.slice(last + 1), ...OVERVIEW_CARD_SPECS.slice(0, last + 1)];

  return { cards: page, hidden: rest.filter(card => !page.includes(card)).map(({ id }) => id) };
}

/** Where each Overview card goes: in two columns, or in pages in a terminal that cannot hold them. */
export function overviewLayout(request: OverviewLayoutRequest): OverviewLayout {
  const rows = request.panelRows - noticeRows(request);
  const wide = sideBySide(request);
  const paged = wide === undefined && minRows(OVERVIEW_CARD_SPECS) > rows;
  const cardRows = paged ? rows - HINT_ROWS : rows;
  const { cards, hidden } = paged ? shownPage(cardRows, request.shown) : { cards: OVERVIEW_CARD_SPECS, hidden: [] };
  const columns = wide ?? [{ x: 0, width: request.columns, cards }];

  return {
    noticeRows: noticeRows(request),
    columns: columns.map(column => column.cards.map(({ id }) => id)),
    boxes: Object.fromEntries(columns.flatMap(column => columnBoxes(column, cardRows, request))),
    hidden,
  };
}
