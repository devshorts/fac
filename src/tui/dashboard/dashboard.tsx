import { Box } from 'ink';

import type { TaskView } from '../../engine/engine-contracts.js';
import type { DashboardRow } from '../../views/task-order.js';
import type { DashboardLayout } from '../screen-layout.js';
import type { ScrollWindow } from '../text/scroll-window.js';
import type { StyledLine } from '../text/styled-text.js';

import { TaskDetail } from './task-detail.js';
import { TaskList } from './task-list.js';

export interface DashboardProps {
  readonly rows: readonly DashboardRow[];
  readonly selected: TaskView | undefined;
  readonly showAll: boolean;
  /** The text `rows` are filtered by; empty when they are not. */
  readonly search: string;
  readonly waitingFor: (view: TaskView) => string | undefined;
  /** The detail pane of the selected task. */
  readonly detailLines: readonly StyledLine[];
  readonly detailWindow: ScrollWindow;
  /** The detail pane's prompt or gate questions have the keys. */
  readonly detailFocused: boolean;
  readonly layout: DashboardLayout;
  /** The divider is grabbed; its border columns show highlighted while the panes sit side by side. */
  readonly dividerActive: boolean;
}

/** The task list beside (or above) the detail of the selected task. */
export function Dashboard(props: DashboardProps) {
  const { rows, selected, showAll, search, waitingFor, detailLines, detailWindow, detailFocused, layout } = props;
  const dividerActive = props.dividerActive && layout.arrangement === 'split';

  return (
    <Box flexDirection={layout.arrangement === 'split' ? 'row' : 'column'} flexShrink={0}>
      <TaskList
        rows={rows}
        selectedId={selected?.task.id}
        showAll={showAll}
        search={search}
        waitingFor={waitingFor}
        layout={layout}
        dividerActive={dividerActive}
      />
      <TaskDetail
        lines={detailLines}
        window={detailWindow}
        focused={detailFocused}
        layout={layout}
        dividerActive={dividerActive}
      />
    </Box>
  );
}
