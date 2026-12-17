import type { WorktreeChangesRead } from '../dashboard/use-worktree-changes.js';
import type { TaskViewLayout } from '../screen-layout.js';
import type { StageTimelineView } from './stage-timeline-view.js';
import type { TaskViewModel } from './task-view-model.js';
import type { CardsPane } from './task-view-tabs.js';

import { buildStageTimeline } from '../../views/stage-timeline.js';
import { cardBodyRows, overviewCardWidths, overviewLayout, type OverviewLayout } from '../overview-layout.js';
import { perCard } from './overview-card-specs.js';
import { compactCards, type OverviewCards, overviewTextCards, stageTimesCard } from './overview-cards.js';
import { overviewWindows, type OverviewWindows } from './overview-windows.js';
import { focusedCard, type ViewState } from './task-view-state.js';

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
}

interface OverviewFrameRequest extends OverviewInputs {
  readonly model: TaskViewModel;
  /** The cards of the shown tab. */
  readonly pane: CardsPane;
  /** Resolved. */
  readonly state: ViewState;
  readonly layout: Pick<TaskViewLayout, 'columns' | 'headerRows' | 'panelRows'>;
}

/** Sizes the cards from their text, then draws the timeline in the rows its card got. */
export function overviewFrame(request: OverviewFrameRequest): OverviewFrame {
  const { model, pane, state, now, timelineView, changes } = request;
  const { columns, headerRows, panelRows } = request.layout;

  const space = {
    node: pane.node,
    columns,
    panelRows,
    notice: model.boardsNotice !== undefined,
    compact: compactCards(model),
  };

  const widths = overviewCardWidths(space);
  const timeline = buildStageTimeline({ ...model.overview, now });
  const textCards = overviewTextCards({ model, timeline, changes, widths });

  const withTimeline = (rows: number): OverviewCards => ({
    ...textCards,
    stageTimes: stageTimesCard(timeline, timelineView.draw(timeline, { columns: widths.stageTimes, rows })),
  });

  const tallest = withTimeline(panelRows);

  const layout = overviewLayout({
    ...space,
    headerRows,
    wants: perCard(({ id }) => tallest[id].lines.length),
    shown: focusedCard(state) ?? pane.cards[0],
  });

  const rows = perCard(({ id }) => cardBodyRows(layout, id));

  return {
    layout,
    windows: overviewWindows(withTimeline(rows.stageTimes), { rows, state }),
    selectableRows: textCards.links.selectableRows ?? [],
  };
}
