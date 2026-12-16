import type { WorktreeChangesRead } from '../dashboard/use-worktree-changes.js';
import type { StageTimelineView } from './stage-timeline-view.js';
import type { TaskViewModel } from './task-view-model.js';

import { buildStageTimeline } from '../../views/stage-timeline.js';
import { overviewCardWidths, overviewLayout, type OverviewLayout } from '../overview-layout.js';
import { CARD_CHROME_ROWS } from '../screen-layout.js';
import { perCard } from './overview-card-specs.js';
import { type OverviewCards, overviewTextCards, stageTimesCard } from './overview-cards.js';
import { overviewWindows, type OverviewWindows } from './overview-windows.js';
import { FIRST_OVERVIEW_CARD, focusedCard, type ViewState } from './task-view-state.js';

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
  /** Resolved. */
  readonly state: ViewState;
  readonly columns: number;
  readonly panelRows: number;
}

/** Sizes the cards from their text, then draws the timeline in the rows its card got. */
export function overviewFrame(request: OverviewFrameRequest): OverviewFrame {
  const { model, state, columns, panelRows, now, timelineView, changes } = request;
  const space = { columns, panelRows, notice: model.boardsNotice !== undefined };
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
    wants: perCard(({ id }) => tallest[id].lines.length),
    shown: focusedCard(state) ?? FIRST_OVERVIEW_CARD,
  });

  const rows = perCard(({ id }) => Math.max((layout.boxes[id]?.height ?? 0) - CARD_CHROME_ROWS, 0));

  return {
    layout,
    windows: overviewWindows(withTimeline(rows.stageTimes), { rows, state }),
    selectableRows: textCards.links.selectableRows ?? [],
  };
}
