import type { ReactNode } from 'react';

import { Box } from 'ink';

import type { TaskView } from '../../engine/engine-contracts.js';
import type { TaskListSort } from '../../views/task-sort.js';
import type { ScrollWindow } from '../text/scroll-window.js';
import type { StyledLine } from '../text/styled-text.js';
import type { DashboardLayout } from './dashboard-layout.js';
import type { TaskListContent } from './task-list-content.js';

import { StyledLineText } from '../text/styled-line.js';
import { repoRootLine } from './repo-root-line.js';
import { TaskDetail } from './task-detail.js';
import { TaskList } from './task-list.js';
import { webDashboardLine } from './web-dashboard-line.js';

export interface DashboardProps {
  readonly content: TaskListContent;
  readonly selected: TaskView | undefined;
  readonly showAll: boolean;
  readonly sort: TaskListSort;
  /** The text the list is filtered by; empty when it is not. */
  readonly search: string;
  readonly waitingFor: (view: TaskView) => string | undefined;
  /** The detail pane of the selected task. */
  readonly detailLines: readonly StyledLine[];
  readonly detailWindow: ScrollWindow;
  /** The talk pane under the detail lines; null when it does not show. */
  readonly detailTalk: ReactNode;
  /** The detail pane's prompt, gate questions or message input have the keys. */
  readonly detailFocused: boolean;
  readonly layout: DashboardLayout;
  /** The divider is grabbed; the borders that meet there show highlighted. */
  readonly dividerActive: boolean;
  /** URL of the live dashboard server (`fac web` or a TUI); undefined when none runs. */
  readonly webUrl: string | undefined;
  /** The main checkout fac runs on (FactoryPaths.repoRoot). */
  readonly repoRoot: string;
  /** Shown as ~ in the repo path; undefined shows it in full. */
  readonly home: string | undefined;
}

/**
 * The task list and the detail of the selected task where the layout puts them, then the repo line and the web
 * dashboard line.
 */
export function Dashboard(props: DashboardProps) {
  const { content, selected, showAll, search, waitingFor, detailLines, detailWindow, detailTalk, detailFocused } =
    props;

  const { sort, layout, dividerActive, webUrl, repoRoot, home } = props;

  const list = (
    <TaskList
      key="list"
      content={content}
      selectedId={selected?.task.id}
      showAll={showAll}
      sort={sort}
      search={search}
      waitingFor={waitingFor}
      layout={layout}
      dividerActive={dividerActive}
    />
  );

  const detail = layout.arrangement !== 'list-only' && (
    <TaskDetail
      key="detail"
      lines={detailLines}
      window={detailWindow}
      talk={detailTalk}
      focused={detailFocused}
      layout={layout}
      dividerActive={dividerActive}
    />
  );

  return (
    <Box flexDirection="column" flexShrink={0}>
      <Box flexDirection={layout.arrangement === 'row' ? 'row' : 'column'} flexShrink={0}>
        {layout.listFirst ? [list, detail] : [detail, list]}
      </Box>
      <Box height={1} width={layout.columns} overflow="hidden" flexShrink={0}>
        <StyledLineText line={repoRootLine(repoRoot, home, layout.columns)} />
      </Box>
      <Box height={1} width={layout.columns} overflow="hidden" flexShrink={0}>
        <StyledLineText line={webDashboardLine(webUrl, layout.columns)} />
      </Box>
    </Box>
  );
}
