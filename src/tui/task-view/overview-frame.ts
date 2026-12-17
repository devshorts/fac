import type { WorktreeChangesRead } from '../dashboard/use-worktree-changes.js';
import type { Box } from '../screen-layout.js';
import type { StageTimelineView } from './stage-timeline-view.js';
import type { TaskViewModel } from './task-view-model.js';
import type { CardsPane } from './task-view-tabs.js';

import { buildStageTimeline } from '../../views/stage-timeline.js';
import { cardBodyRows, overviewCardWidths, overviewLayout, type OverviewLayout } from '../overview-layout.js';
import { type OverviewCard, perCard } from './overview-card-specs.js';
import { compactCards, type OverviewCards, overviewTextCards, stageTimesCard } from './overview-cards.js';
import { overviewWindows, type OverviewWindows } from './overview-windows.js';
import { type ViewState } from './task-view-state.js';

/** What the Overview draws besides the model: read on every render. */
export interface OverviewInputs {
  readonly now: Date;
  readonly timelineView: StageTimelineView;
  /** undefined: the first read has not finished. */
  readonly changes: WorktreeChangesRead | undefined;
}

export interface OverviewFrame {
  readonly layout: OverviewLayout;
  readonly windows: OverviewWindows;
  /** Links card row of each link. */
  readonly selectableRows: readonly number[];
  /** The boards notice; set on the first cards pane of a tab only. */
  readonly notice: string | undefined;
}

interface OverviewFrameRequest extends OverviewInputs {
  readonly model: TaskViewModel;
  /** A cards pane of the shown tab. */
  readonly pane: CardsPane;
  /** Resolved. */
  readonly state: ViewState;
  /** The cells of `pane`. */
  readonly panel: Box;
  readonly notice: string | undefined;
}

/** The card whose page shows: the first on the tab bar, else the one that has or last had the focus. */
function shownCard({ cards }: CardsPane, { card, focus }: ViewState): OverviewCard {
  return focus !== 'tabs' && cards.includes(card) ? card : cards[0];
}

/** Sizes the cards from their text, then draws the timeline in the rows its card got. */
export function overviewFrame(request: OverviewFrameRequest): OverviewFrame {
  const { model, pane, panel, notice, state, now, timelineView, changes } = request;

  const space = {
    node: pane.node,
    panel,
    notice: notice !== undefined,
    compact: compactCards(model),
  };

  const widths = overviewCardWidths(space);
  const timeline = buildStageTimeline({ ...model.overview, now });
  const textCards = overviewTextCards({ model, timeline, changes, widths });

  const withTimeline = (rows: number): OverviewCards => ({
    ...textCards,
    stageTimes: stageTimesCard(timeline, timelineView.draw(timeline, { columns: widths.stageTimes, rows })),
  });

  const tallest = withTimeline(panel.height);

  const layout = overviewLayout({
    ...space,
    wants: perCard(({ id }) => tallest[id].lines.length),
    shown: shownCard(pane, state),
  });

  const rows = perCard(({ id }) => cardBodyRows(layout, id));

  return {
    layout,
    windows: overviewWindows(withTimeline(rows.stageTimes), { rows, widths, state }),
    selectableRows: textCards.links.selectableRows ?? [],
    notice,
  };
}
