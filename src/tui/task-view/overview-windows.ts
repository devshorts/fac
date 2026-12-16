import type { PaneContent } from '../hit-regions.js';
import type { FocusContext } from './task-view-focus.js';
import type { ArtifactLines, OverviewCards } from './task-view-model.js';

import { clampIndex } from '../clamp.js';
import { listWindowStart, type OverviewLayout } from '../screen-layout.js';
import { plainLine, type StyledLine } from '../text/styled-text.js';
import { clampScroll, type ViewState } from './task-view-state.js';

/** What each Overview card shows. `lines` + `scroll` is the shape the hit-test model reads. */
export interface OverviewWindows {
  /** Exactly the visible rows (scroll 0), ending in `<n> more lines` when text remains below. */
  readonly brief: PaneContent;
  /** All rows, with scroll at the window that keeps the selected link in view; without links, at the card's own offset. */
  readonly artifacts: PaneContent;
  readonly decisions: PaneContent;
  readonly liveChat: PaneContent;
  readonly cardSizes: FocusContext['cards'];
}

function briefWindow(lines: readonly StyledLine[], request: { scroll: number; rows: number }): PaneContent {
  const scroll = clampScroll(request.scroll, lines.length, request.rows);
  if (lines.length - scroll <= request.rows) {
    return { lines: lines.slice(scroll, scroll + request.rows), scroll: 0 };
  }
  const shown = Math.max(request.rows - 1, 0);
  const more = plainLine(`${lines.length - scroll - shown} more lines`, 'dim');

  return { lines: [...lines.slice(scroll, scroll + shown), more], scroll: 0 };
}

function artifactsScroll(
  { lines, selectableRows }: ArtifactLines,
  request: { state: Pick<ViewState, 'cardScroll' | 'link'>; rows: number }
): number {
  const { state, rows } = request;
  const selectedRow = selectableRows[clampIndex(state.link, selectableRows.length)];

  return selectedRow === undefined
    ? clampScroll(state.cardScroll.artifacts, lines.length, rows)
    : listWindowStart(selectedRow, lines.length, rows);
}

export function overviewWindows(
  cards: OverviewCards,
  request: { layout: OverviewLayout; state: Pick<ViewState, 'cardScroll' | 'link'> }
): OverviewWindows {
  const { layout, state } = request;

  return {
    brief: briefWindow(cards.brief, { scroll: state.cardScroll.brief, rows: layout.briefBody }),
    artifacts: {
      lines: cards.artifacts.lines,
      scroll: artifactsScroll(cards.artifacts, { state, rows: layout.artifactsBody }),
    },
    decisions: {
      lines: cards.decisions,
      scroll: clampScroll(state.cardScroll.decisions, cards.decisions.length, layout.decisionsBody),
    },
    liveChat: {
      lines: cards.liveChat,
      scroll: clampScroll(state.cardScroll.liveChat, cards.liveChat.length, layout.liveChatBody),
    },
    cardSizes: {
      brief: { lineCount: cards.brief.length, viewport: layout.briefBody },
      artifacts: { lineCount: cards.artifacts.lines.length, viewport: layout.artifactsBody },
      decisions: { lineCount: cards.decisions.length, viewport: layout.decisionsBody },
      liveChat: { lineCount: cards.liveChat.length, viewport: layout.liveChatBody },
    },
  };
}
