import type { ReactNode } from 'react';

import { Box } from 'ink';

import type { StyledLine } from '../text/styled-text.js';
import type { FilesFrame } from './files/files-panes.js';
import type { OverviewWindows } from './overview-windows.js';
import type { TaskViewModel } from './task-view-model.js';

import { Card } from '../card.js';
import { overviewCardBoxes, PANEL_TOP, type TaskViewLayout, taskViewPaneBoxes } from '../screen-layout.js';
import { TextViewport } from '../text/text-viewport.js';
import { ContextTab } from './context-tab.js';
import { FilesTab } from './files/files-tab.js';
import { OverviewTab } from './overview-tab.js';
import { TaskViewHeaderView } from './task-view-header-view.js';
import { focusedCard, type ViewState } from './task-view-state.js';
import { ViewTabStrip } from './view-tab-strip.js';

export interface TaskViewProps {
  readonly model: TaskViewModel;
  /** Resolved. */
  readonly state: ViewState;
  readonly layout: TaskViewLayout;
  readonly fileNames: readonly string[];
  /** textTabLines for the current tab. */
  readonly lines: readonly StyledLine[];
  /** Clamped first visible line. */
  readonly scroll: number;
  readonly overview: OverviewWindows;
  /** Row of the selected Artifacts link. */
  readonly selectedArtifactRow: number | undefined;
  /** <ChatInput>, rendered on the Chat tab only. */
  readonly chatInput: ReactNode;
  /** Set on the Files tab only. */
  readonly files: FilesFrame | undefined;
  /** <FileChatInput>, rendered on the Files tab while it is open. */
  readonly fileChatInput: ReactNode;
}

const EMPTY_TEXT = { chat: 'Nothing said yet.', brief: 'No brief.md yet.', log: 'No output yet.' } as const;

function Panel(props: TaskViewProps) {
  const { model, state, layout, fileNames, lines, scroll } = props;
  const { panel } = taskViewPaneBoxes(layout);
  switch (state.tab) {
    case 'overview':
      return (
        <OverviewTab
          windows={props.overview}
          arrangement={layout.overview.arrangement}
          boxes={overviewCardBoxes(layout)}
          selectedRow={props.selectedArtifactRow}
          liveChatSubtitle={model.stagePersona}
          focusedCard={focusedCard(state)}
          notice={model.boardsNotice}
          columns={layout.columns}
        />
      );
    case 'context':
      return (
        <ContextTab
          fileNames={fileNames}
          selected={state.file}
          focus={state.focus}
          layout={layout.context}
          boxes={taskViewPaneBoxes(layout)}
          lines={lines}
          scroll={scroll}
        />
      );
    case 'files':
      return props.files === undefined ? null : (
        <FilesTab
          files={props.files}
          focus={state.focus}
          layout={layout.files}
          scroll={scroll}
          chatInput={props.fileChatInput}
        />
      );
    case 'chat':
      return (
        <Card focused={state.focus === 'input'} width={panel.width} height={panel.height}>
          <TextViewport
            lines={lines}
            scroll={scroll}
            height={layout.chatViewport}
            emptyText={EMPTY_TEXT.chat}
            position={false}
          />
          {props.chatInput}
        </Card>
      );
    case 'brief':
    case 'log':
      return (
        <Card focused={state.focus === 'panel'} width={panel.width} height={panel.height}>
          <TextViewport
            lines={lines}
            scroll={scroll}
            height={layout.textViewport}
            emptyText={EMPTY_TEXT[state.tab]}
            position
          />
        </Card>
      );
  }
}

/** The full-screen task view: header, tab strip, then the panel of the selected tab, exactly PANEL_TOP + panelRows rows. */
export function TaskView(props: TaskViewProps) {
  const { model, state, layout, fileNames } = props;

  return (
    <Box flexDirection="column" height={PANEL_TOP + layout.panelRows} overflow="hidden" flexShrink={0}>
      <TaskViewHeaderView header={model.header} width={layout.columns} />
      <ViewTabStrip active={state.tab} fileCount={fileNames.length} barFocused={state.focus === 'tabs'} />
      <Panel {...props} />
    </Box>
  );
}
