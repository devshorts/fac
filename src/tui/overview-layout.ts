import type { LayoutNode, SplitNode } from './layout/layout-schema.js';
import type { OverviewCard } from './task-view/overview-card-specs.js';

import { rowColumns } from './layout/screen-boxes.js';
import { type Box, CARD_CHROME_ROWS, type HeaderRows, innerWidth, panelTop, splitSizes } from './screen-layout.js';
import { perCard } from './task-view/overview-card-specs.js';
import { cardOfWidget } from './task-view/task-view-tabs.js';

/** Outer rows of a compact card. */
const COMPACT_ROWS = 1;

/** The row under the cards that names those on other pages. */
const HINT_ROWS = 1;

export interface OverviewSpace {
  /** The cards and how the tree arranges them. */
  readonly node: LayoutNode;
  readonly columns: number;
  readonly panelRows: number;
  /** The boards notice takes the first row. */
  readonly notice: boolean;
  /** Cards drawn as one line with no border. */
  readonly compact: readonly OverviewCard[];
}

export interface OverviewLayout {
  readonly noticeRows: 0 | 1;
  /** Frame boxes; a card on another page has none. */
  readonly boxes: Readonly<Partial<Record<OverviewCard, Box>>>;
  /** The cards on other pages, from the one that next-card visits after this page. */
  readonly hidden: readonly OverviewCard[];
  /** Cards drawn as one line with no border. */
  readonly compact: readonly OverviewCard[];
}

/** What a card's spec asks for, or one row when it is compact. */
interface SizedCard {
  readonly kind: 'card';
  readonly id: OverviewCard;
  readonly minRows: number;
  readonly fills: boolean;
  /** Never grows to fit its text. */
  readonly compact: boolean;
}

/** Two stacks side by side, or under each other with the rows divided by a ratio. */
interface SplitBlock {
  readonly kind: 'split';
  /** Set when the stacks lie under each other. */
  readonly ratio: number | undefined;
  readonly stacks: readonly [CardStack, CardStack];
}

type Block = SizedCard | SplitBlock;

/** Blocks under each other that share their rows by what their cards want. */
interface CardStack {
  readonly x: number;
  readonly width: number;
  readonly blocks: readonly Block[];
}

const SPECS = perCard(spec => spec);

function noticeRows({ notice }: OverviewSpace): 0 | 1 {
  return notice ? 1 : 0;
}

function sum(counts: readonly number[]): number {
  return counts.reduce((total, count) => total + count, 0);
}

/** The rows of a split from those of its stacks. */
function splitRows({ ratio, stacks }: SplitBlock, rowsOf: (stack: CardStack) => number): number {
  const rows = stacks.map(rowsOf);

  return ratio === undefined ? Math.max(...rows) : sum(rows);
}

function minRows(block: Block): number {
  return block.kind === 'card' ? block.minRows : splitRows(block, stackMinRows);
}

function stackMinRows({ blocks }: CardStack): number {
  return sum(blocks.map(minRows));
}

type CardRows = Readonly<Record<OverviewCard, number>>;

/** Outer rows that show all the text of a block; at least its minimum. */
function wantedRows(block: Block, wants: CardRows): number {
  if (block.kind === 'split') {
    return splitRows(block, ({ blocks }) => sum(blocks.map(inner => wantedRows(inner, wants))));
  }

  return block.compact ? block.minRows : Math.max(wants[block.id] + CARD_CHROME_ROWS, block.minRows);
}

/** The cards of a block, in tree order. */
function cardsIn(block: Block): SizedCard[] {
  return block.kind === 'card' ? [block] : block.stacks.flatMap(stackCards);
}

function stackCards({ blocks }: CardStack): SizedCard[] {
  return blocks.flatMap(cardsIn);
}

function fills(block: Block): boolean {
  return cardsIn(block).some(card => card.fills);
}

function sizedCard(id: OverviewCard, compact: OverviewSpace['compact']): SizedCard {
  const isCompact = compact.includes(id);

  return {
    kind: 'card',
    id,
    minRows: isCompact ? COMPACT_ROWS : SPECS[id].minRows,
    fills: SPECS[id].fills,
    compact: isCompact,
  };
}

/** Where a subtree's cards go. */
interface StackPlace {
  readonly x: number;
  readonly width: number;
  readonly compact: OverviewSpace['compact'];
}

/** The blocks of a subtree, from the top down. */
function blocksOf(node: LayoutNode, place: StackPlace): Block[] {
  if (node.type === 'split') {
    return splitBlocks(node, place);
  }
  const id = cardOfWidget(node.widget);

  return id === undefined ? [] : [sizedCard(id, place.compact)];
}

/** A column without a ratio and a row that is too narrow add their blocks to the stack they are in. */
function splitBlocks(node: SplitNode, place: StackPlace): Block[] {
  const [first, second] = node.children;

  const sideBySide = rowColumns(node, place.width);
  if (sideBySide !== undefined) {
    const [left, right] = sideBySide;

    const stacks = [
      stackOf(first, { ...place, width: left }),
      stackOf(second, { ...place, x: place.x + left, width: right }),
    ] as const;

    return [{ kind: 'split', ratio: undefined, stacks }];
  }
  if (node.direction === 'column' && node.ratio !== undefined) {
    return [{ kind: 'split', ratio: node.ratio, stacks: [stackOf(first, place), stackOf(second, place)] }];
  }

  return [...blocksOf(first, place), ...blocksOf(second, place)];
}

function stackOf(node: LayoutNode, place: StackPlace): CardStack {
  return { x: place.x, width: place.width, blocks: blocksOf(node, place) };
}

function treeStack({ node, columns, compact }: OverviewSpace): CardStack {
  return stackOf(node, { x: 0, width: columns, compact });
}

function fitsPanel(stack: CardStack, space: OverviewSpace): boolean {
  return stackMinRows(stack) <= space.panelRows - noticeRows(space);
}

/** The cards in tree order, as many on each page as their minimums allow, and at least one. */
function cardPages(cards: readonly SizedCard[], rows: number): SizedCard[][] {
  const pages: SizedCard[][] = [];

  for (const card of cards) {
    const page = pages.at(-1);
    if (page !== undefined && sum([...page, card].map(minRows)) <= rows) {
      page.push(card);
    } else {
      pages.push([card]);
    }
  }

  return pages;
}

/** Outer columns of each card in a stack. */
function stackWidths({ width, blocks }: CardStack): (readonly [OverviewCard, number])[] {
  return blocks.flatMap(block =>
    block.kind === 'card' ? [[block.id, width] as const] : block.stacks.flatMap(stackWidths)
  );
}

/** Text columns of each card; known before any card is wrapped. A card the tree does not hold gets the full width. */
export function overviewCardWidths(space: OverviewSpace): CardRows {
  const stack = treeStack(space);
  const widths = new Map(fitsPanel(stack, space) ? stackWidths(stack) : []);

  return perCard(({ id }) => innerWidth(widths.get(id) ?? space.columns));
}

/** Rows handed out one at a time, block after block, up to what each block still wants. */
function takeTurns(wanted: readonly number[], rows: number): number[] {
  const turns = wanted.flatMap((count, block) =>
    Array.from({ length: Math.min(count, rows) }, (_, round) => ({ block, round }))
  );

  const given = turns.toSorted((a, b) => a.round - b.round).slice(0, rows);

  return wanted.map((_, block) => given.filter(turn => turn.block === block).length);
}

/** Outer rows of each block; they add up to `rows`. */
function shareRows(
  blocks: readonly Block[],
  { rows, wants }: { readonly rows: number; readonly wants: CardRows }
): number[] {
  const spare = Math.max(rows - sum(blocks.map(minRows)), 0);
  const missing = blocks.map(block => wantedRows(block, wants) - minRows(block));
  const first = blocks.map((block, index) => (fills(block) ? Math.min(missing[index] ?? 0, spare) : 0));

  const turns = takeTurns(
    blocks.map((block, index) => (fills(block) ? 0 : (missing[index] ?? 0))),
    spare - sum(first)
  );

  const heights = blocks.map((block, index) => minRows(block) + (first[index] ?? 0) + (turns[index] ?? 0));
  const leftover = rows - sum(heights);
  const filler = blocks.find(fills) ?? blocks.at(-1);

  return heights.map((height, index) => (blocks[index] === filler ? height + leftover : height));
}

interface OverviewLayoutRequest extends OverviewSpace {
  readonly headerRows: HeaderRows;
  /** Body rows. */
  readonly wants: CardRows;
  /** The focused card, else the first; its page shows. */
  readonly shown: OverviewCard;
}

/** The rows a stack or a block fills. */
interface RowSpan {
  readonly y: number;
  readonly rows: number;
}

type CardBoxes = [OverviewCard, Box][];

/** Stacks side by side take all the rows; a ratio divides them, as far as the minimums of both stacks allow. */
function splitSpans({ ratio, stacks }: SplitBlock, { y, rows }: RowSpan): readonly [RowSpan, RowSpan] {
  if (ratio === undefined) {
    return [
      { y, rows },
      { y, rows },
    ];
  }
  const [minFirst, minSecond] = [stackMinRows(stacks[0]), stackMinRows(stacks[1])];
  const { first, second } = splitSizes(rows, ratio, { minFirst, minSecond, defaultFirst: () => minFirst });

  return [
    { y, rows: first },
    { y: y + first, rows: second },
  ];
}

function stackBoxes(stack: CardStack, { y, rows }: RowSpan, wants: CardRows): CardBoxes {
  const { x, width, blocks } = stack;
  const heights = shareRows(blocks, { rows, wants });
  let top = y;

  return blocks.flatMap((block, index): CardBoxes => {
    const height = heights[index] ?? 0;
    const span = { y: top, rows: height };
    top += height;
    if (block.kind === 'card') {
      return [[block.id, { x, y: span.y, width, height }]];
    }
    const [first, second] = splitSpans(block, span);

    return [...stackBoxes(block.stacks[0], first, wants), ...stackBoxes(block.stacks[1], second, wants)];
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

/** Where each Overview card goes: as the tree says, or in pages of one column in a terminal that cannot hold that. */
export function overviewLayout(request: OverviewLayoutRequest): OverviewLayout {
  const { columns, compact, headerRows, panelRows, shown, wants } = request;
  const y = panelTop(headerRows) + noticeRows(request);
  const rows = panelRows - noticeRows(request);
  const stack = treeStack(request);
  const base = { noticeRows: noticeRows(request), compact };
  if (fitsPanel(stack, request)) {
    return { ...base, boxes: Object.fromEntries(stackBoxes(stack, { y, rows }, wants)), hidden: [] };
  }
  const cardRows = rows - HINT_ROWS;
  const { cards, hidden } = shownPage(stackCards(stack), { rows: cardRows, shown });
  const page = { x: 0, width: columns, blocks: cards };

  return { ...base, boxes: Object.fromEntries(stackBoxes(page, { y, rows: cardRows }, wants)), hidden };
}

/** Rows of text a card shows; 0 while it is on another page. */
export function cardBodyRows({ boxes, compact }: OverviewLayout, card: OverviewCard): number {
  const chromeRows = compact.includes(card) ? 0 : CARD_CHROME_ROWS;

  return Math.max((boxes[card]?.height ?? 0) - chromeRows, 0);
}
