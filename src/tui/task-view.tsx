import { Box } from 'ink';
import type { ReactNode } from 'react';

import { FilesTab } from './files-tab.js';
import { OverviewTab } from './overview-tab.js';
import type { OverviewWindows } from './overview-windows.js';
import type { TaskViewLayout } from './screen-layout.js';
import type { StyledLine } from './styled-text.js';
import { TaskViewHeaderView } from './task-view-header-view.js';
import type { TaskViewModel } from './task-view-model.js';
import type { ViewState } from './task-view-state.js';
import { TextViewport } from './text-viewport.js';
import { BORDER_COLOR, FOCUS_BORDER_COLOR } from './theme.js';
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
}

const EMPTY_TEXT = { chat: 'Nothing said yet.', brief: 'No brief.md yet.', log: 'No output yet.' } as const;

function PanelBox({ focused, height, children }: { readonly focused: boolean; readonly height: number; readonly children: ReactNode }) {
  return (
    <Box
      flexDirection="column"
      borderStyle="round"
      borderColor={focused ? FOCUS_BORDER_COLOR : BORDER_COLOR}
      paddingX={1}
      height={height}
      overflow="hidden"
      flexShrink={0}
    >
      {children}
    </Box>
  );
}

function Panel(props: TaskViewProps) {
  const { model, state, layout, fileNames, lines, scroll } = props;
  switch (state.tab) {
    case 'overview':
      return (
        <OverviewTab
          windows={props.overview}
          layout={layout.overview}
          columns={layout.columns}
          selectedRow={props.selectedArtifactRow}
          liveChatSubtitle={model.stagePersona}
          focused={state.focus === 'panel'}
        />
      );
    case 'files':
      return (
        <FilesTab
          fileNames={fileNames}
          selected={state.file}
          focus={state.focus}
          layout={layout.files}
          height={layout.panelRows}
          lines={lines}
          scroll={scroll}
        />
      );
    case 'chat':
      return (
        <PanelBox focused={state.focus === 'input'} height={layout.panelRows}>
          <TextViewport lines={lines} scroll={scroll} height={layout.chatViewport} emptyText={EMPTY_TEXT.chat} position={false} />
          {props.chatInput}
        </PanelBox>
      );
    case 'brief':
    case 'log':
      return (
        <PanelBox focused={state.focus === 'panel'} height={layout.panelRows}>
          <TextViewport lines={lines} scroll={scroll} height={layout.textViewport} emptyText={EMPTY_TEXT[state.tab]} position />
        </PanelBox>
      );
  }
}

/** The full-screen task view: header, tab strip, then the panel of the selected tab, exactly panelRows + 5 rows. */
export function TaskView(props: TaskViewProps) {
  const { model, state, layout, fileNames } = props;
  return (
    <Box flexDirection="column" height={layout.panelRows + 5} overflow="hidden" flexShrink={0}>
      <TaskViewHeaderView header={model.header} width={layout.columns} />
      <ViewTabStrip active={state.tab} fileCount={fileNames.length} barFocused={state.focus === 'tabs'} />
      <Panel {...props} />
    </Box>
  );
}
