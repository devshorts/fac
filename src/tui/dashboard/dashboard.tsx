import { Box } from 'ink';

import type { TaskView } from '../../engine/engine-contracts.js';
import type { DashboardLayout } from '../screen-layout.js';
import type { ScrollWindow } from '../text/scroll-window.js';
import type { StyledLine } from '../text/styled-text.js';
import type { TaskListContent } from './task-list-content.js';

import { StyledLineText } from '../text/styled-line.js';
import { TaskDetail } from './task-detail.js';
import { TaskList } from './task-list.js';
import { webDashboardLine } from './web-dashboard-line.js';

export interface DashboardProps {
  readonly content: TaskListContent;
  readonly selected: TaskView | undefined;
  readonly showAll: boolean;
  /** The text the list is filtered by; empty when it is not. */
  readonly search: string;
  readonly waitingFor: (view: TaskView) => string | undefined;
  /** The detail pane of the selected task. */
  readonly detailLines: readonly StyledLine[];
  readonly detailWindow: ScrollWindow;
  /** The detail pane's prompt or gate questions have the keys. */
  readonly detailFocused: boolean;
  readonly layout: DashboardLayout;
  /** The divider is grabbed; its border rows show highlighted. */
  readonly dividerActive: boolean;
  /** URL of the live `fac web` server; undefined when none runs. */
  readonly webUrl: string | undefined;
}

/** The task list above the detail of the selected task, or alone in a short terminal; then the web dashboard line. */
export function Dashboard(props: DashboardProps) {
  const { content, selected, showAll, search, waitingFor, detailLines, detailWindow, detailFocused } = props;
  const { layout, dividerActive, webUrl } = props;

  return (
    <Box flexDirection="column" flexShrink={0}>
      <TaskList
        content={content}
        selectedId={selected?.task.id}
        showAll={showAll}
        search={search}
        waitingFor={waitingFor}
        layout={layout}
        dividerActive={dividerActive}
      />
      {layout.arrangement === 'stacked' && (
        <TaskDetail
          lines={detailLines}
          window={detailWindow}
          focused={detailFocused}
          layout={layout}
          dividerActive={dividerActive}
        />
      )}
      <Box height={1} width={layout.list.width} overflow="hidden" flexShrink={0}>
        <StyledLineText line={webDashboardLine(webUrl, layout.list.width)} />
      </Box>
    </Box>
  );
}
