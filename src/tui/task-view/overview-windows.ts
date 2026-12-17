import type { PaneContent } from '../hit-regions.js';
import type { CardBody, OverviewCards } from './overview-cards.js';
import type { FocusContext } from './task-view-focus.js';

import { clampIndex } from '../clamp.js';
import { CARD_HEADING_GAP, listWindowStart } from '../screen-layout.js';
import { displayWidth } from '../text/display-width.js';
import { type OverviewCard, perCard } from './overview-card-specs.js';
import { clampScroll, type ViewState } from './task-view-state.js';

/** The part of a card body that shows, and what its heading says after the title. */
export interface CardWindow extends PaneContent {
  readonly subtitle: string | undefined;
}

/** What each Overview card shows. `lines` + `scroll` is the shape the hit-test model reads. */
export interface OverviewWindows {
  readonly cards: Readonly<Record<OverviewCard, CardWindow>>;
  readonly cardSizes: FocusContext['cards'];
}

function firstLineShown(
  { lines, selectableRows = [], keepVisible }: CardBody,
  request: { cardScroll: number | undefined; link: number; rows: number }
): number {
  const { cardScroll, link, rows } = request;
  const selectedRow = selectableRows[clampIndex(link, selectableRows.length)];
  if (selectedRow !== undefined) {
    return listWindowStart(selectedRow, lines.length, rows);
  }
  if (cardScroll !== undefined) {
    return clampScroll(cardScroll, lines.length, rows);
  }

  return keepVisible === undefined
    ? 0
    : Math.min(keepVisible.first, listWindowStart(keepVisible.last, lines.length, rows));
}

function linesBelowLabel(count: number): string[] {
  if (count <= 0) {
    return [];
  }

  return [count === 1 ? '1 more line' : `${count} more lines`];
}

/** The longest form of the subtitle that leaves room for `below`, then `below`; undefined when both are empty. */
function headingAfterTitle(
  { subtitle = '', shorterSubtitles = [] }: Pick<CardBody, 'shorterSubtitles' | 'subtitle'>,
  { below, columns }: { below: readonly string[]; columns: number }
): string | undefined {
  const headings = [subtitle, ...shorterSubtitles].map(form =>
    [form, ...below].filter(part => part !== '').join(CARD_HEADING_GAP)
  );

  const heading = headings.find(text => displayWidth(text) <= columns) ?? headings.at(-1);

  return heading === '' ? undefined : heading;
}

/** `columns`: what the heading has after the title and its gap. */
function cardWindow(body: CardBody, window: { scroll: number; rows: number; columns: number }): CardWindow {
  const { lines } = body;
  const { scroll, rows, columns } = window;
  const below = linesBelowLabel(lines.length - scroll - rows);

  return { lines, scroll, subtitle: headingAfterTitle(body, { below, columns }) };
}

/** Where each card's window starts and what its heading says. `rows`: body rows of each card; 0 while it is not drawn. */
export function overviewWindows(
  cards: OverviewCards,
  request: {
    readonly rows: Readonly<Record<OverviewCard, number>>;
    /** Text columns of each card. */
    readonly widths: Readonly<Record<OverviewCard, number>>;
    readonly state: Pick<ViewState, 'cardScroll' | 'link'>;
  }
): OverviewWindows {
  const { rows, widths, state } = request;

  const scrolls = perCard(({ id }) =>
    firstLineShown(cards[id], { cardScroll: state.cardScroll[id], link: state.link, rows: rows[id] })
  );

  return {
    cards: perCard(({ id, title }) =>
      cardWindow(cards[id], {
        scroll: scrolls[id],
        rows: rows[id],
        columns: widths[id] - displayWidth(title) - CARD_HEADING_GAP.length,
      })
    ),
    cardSizes: perCard(({ id }) => ({
      lineCount: cards[id].lines.length,
      viewport: rows[id],
      scroll: scrolls[id],
    })),
  };
}
