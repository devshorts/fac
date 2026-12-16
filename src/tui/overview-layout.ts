import type { OverviewCard } from './task-view/overview-card-specs.js';

import { type Box, CARD_CHROME_ROWS, type HeaderRows, innerWidth, panelTop } from './screen-layout.js';
import { OVERVIEW_CARD_SPECS, perCard } from './task-view/overview-card-specs.js';

/** From this width the Overview cards show in two columns, when their rows fit. */
export const OVERVIEW_TWO_COLUMNS_MIN_COLUMNS = 100;

/** Outer rows of a compact card. */
const COMPACT_ROWS = 1;

/** The row under the cards that names those on other pages. */
const HINT_ROWS = 1;

export interface OverviewSpace {
  readonly columns: number;
  readonly panelRows: number;
  /** The boards notice takes the first row. */
  readonly notice: boolean;
  /** Cards drawn as one line with no border. */
  readonly compact: readonly OverviewCard[];
}

export interface OverviewLayout {
  readonly noticeRows: 0 | 1;
  /** Two when wide; else one: the page shown. */
  readonly columns: readonly (readonly OverviewCard[])[];
  /** Frame boxes; a card on another page has none. */
  readonly boxes: Readonly<Partial<Record<OverviewCard, Box>>>;
  /** The cards on other pages, from the one that next-card visits after this page. */
  readonly hidden: readonly OverviewCard[];
  /** Cards drawn as one line with no border. */
  readonly compact: readonly OverviewCard[];
}

/** What a card's spec asks for, or one row when it is compact. */
interface SizedCard {
  readonly id: OverviewCard;
  readonly column: 'left' | 'right';
  readonly minRows: number;
  readonly fills: boolean;
  /** Never grows to fit its text. */
  readonly compact: boolean;
}

/** Cards drawn under each other. */
interface CardColumn {
  readonly x: number;
  readonly width: number;
  readonly cards: readonly SizedCard[];
}

function noticeRows({ notice }: OverviewSpace): 0 | 1 {
  return notice ? 1 : 0;
}

function minRows(cards: readonly SizedCard[]): number {
  return cards.reduce((sum, card) => sum + card.minRows, 0);
}

/** Every card, in focus order. */
function sizedCards({ compact }: OverviewSpace): SizedCard[] {
  return OVERVIEW_CARD_SPECS.map(({ id, column, minRows: specRows, fills }) => {
    const isCompact = compact.includes(id);

    return { id, column, minRows: isCompact ? COMPACT_ROWS : specRows, fills, compact: isCompact };
  });
}

/** The columns side by side, 3:2; undefined when the terminal is too narrow or too short for them. */
function sideBySide(space: OverviewSpace): CardColumn[] | undefined {
  const { columns, panelRows } = space;
  const cards = sizedCards(space);
  const left = cards.filter(({ column }) => column === 'left');
  const right = cards.filter(({ column }) => column === 'right');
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
function cardPages(cards: readonly SizedCard[], rows: number): SizedCard[][] {
  const pages: SizedCard[][] = [];

  for (const card of cards) {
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
  cards: readonly SizedCard[],
  { rows, wants }: { readonly rows: number; readonly wants: Readonly<Record<OverviewCard, number>> }
): number[] {
  const spare = Math.max(rows - minRows(cards), 0);
  const missing = cards.map(card => (card.compact ? 0 : Math.max(wants[card.id] + CARD_CHROME_ROWS - card.minRows, 0)));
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
  readonly headerRows: HeaderRows;
  /** Body rows. */
  readonly wants: Readonly<Record<OverviewCard, number>>;
  /** The focused card, else the first; its page shows. */
  readonly shown: OverviewCard;
}

function columnBoxes(column: CardColumn, rows: number, request: OverviewLayoutRequest): [OverviewCard, Box][] {
  const { x, width, cards } = column;
  const heights = shareRows(cards, { rows, wants: request.wants });
  let y = panelTop(request.headerRows) + noticeRows(request);

  return cards.map(({ id }, index) => {
    const height = heights[index] ?? 0;
    const box = { x, y, width, height };
    y += height;

    return [id, box];
  });
}

function shownPage(
  all: readonly SizedCard[],
  { rows, shown }: { readonly rows: number; readonly shown: OverviewCard }
): { cards: readonly SizedCard[]; hidden: OverviewCard[] } {
  const page = cardPages(all, rows).find(cards => cards.some(({ id }) => id === shown)) ?? [];
  const last = all.findIndex(({ id }) => id === page.at(-1)?.id);
  const rest = [...all.slice(last + 1), ...all.slice(0, last + 1)];

  return { cards: page, hidden: rest.filter(card => !page.includes(card)).map(({ id }) => id) };
}

/** Where each Overview card goes: in two columns, or in pages in a terminal that cannot hold them. */
export function overviewLayout(request: OverviewLayoutRequest): OverviewLayout {
  const all = sizedCards(request);
  const rows = request.panelRows - noticeRows(request);
  const wide = sideBySide(request);
  const paged = wide === undefined && minRows(all) > rows;
  const cardRows = paged ? rows - HINT_ROWS : rows;

  const { cards, hidden } = paged
    ? shownPage(all, { rows: cardRows, shown: request.shown })
    : { cards: all, hidden: [] };

  const columns = wide ?? [{ x: 0, width: request.columns, cards }];

  return {
    noticeRows: noticeRows(request),
    columns: columns.map(column => column.cards.map(({ id }) => id)),
    boxes: Object.fromEntries(columns.flatMap(column => columnBoxes(column, cardRows, request))),
    hidden,
    compact: request.compact,
  };
}

/** Rows of text a card shows; 0 while it is on another page. */
export function cardBodyRows({ boxes, compact }: OverviewLayout, card: OverviewCard): number {
  const chromeRows = compact.includes(card) ? 0 : CARD_CHROME_ROWS;

  return Math.max((boxes[card]?.height ?? 0) - chromeRows, 0);
}
