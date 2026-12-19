import type { ReactNode } from 'react';

import { Box } from 'ink';

import type { CardsPaneFrame, GatePaneFrame, PaneFrame, ViewFrame, ViewPaneFrame } from '../view-frame.js';

import { Card } from '../card.js';
import { PlacedBox } from '../placed-box.js';
import { taskViewPaneBoxes } from '../screen-layout.js';
import { ScrolledText } from '../text/scrolled-text.js';
import { TextViewport } from '../text/text-viewport.js';
import { selectedLinkRow } from '../view-frame.js';
import { ContextTab } from './context-tab.js';
import { FilesTab } from './files/files-tab.js';
import { OverviewTab } from './overview-tab.js';
import { TaskViewHeaderView } from './task-view-header-view.js';
import { focusedCard, withReaderFocused } from './task-view-state.js';
import { shownTabIndex } from './task-view-tabs.js';
import { timingEmptyText } from './timing-lines.js';
import { ViewTabStrip } from './view-tab-strip.js';

export interface TaskViewProps {
  readonly frame: ViewFrame;
  readonly fileNames: readonly string[];
  /** The approve prompt scrolls the file of the pane with the keys. */
  readonly readerFocused: boolean;
  /** <ChatInput>, rendered while Chat is on screen. */
  readonly chatInput: ReactNode;
  /** <FileChatInput>, rendered on Files while it is open. */
  readonly fileChatInput: ReactNode;
}

const EMPTY_TEXT = { chat: 'Nothing said yet.', brief: 'No brief.md yet.', log: 'No output yet.' } as const;

function CardsPanel({ pane, frame }: { readonly pane: CardsPaneFrame; readonly frame: ViewFrame }) {
  const { layout, windows, notice } = pane.overview;

  return (
    <OverviewTab
      layout={layout}
      windows={windows}
      selectedRow={selectedLinkRow(pane.overview, frame.shown.link)}
      focusedCard={focusedCard(frame.shown)}
      notice={notice}
      panel={pane.panel}
    />
  );
}

function GatePanel({ pane, focused }: { readonly pane: GatePaneFrame; readonly focused: boolean }) {
  const { panel } = pane.layout;

  return (
    <Card focused={focused} width={panel.width} height={panel.height}>
      <ScrolledText lines={pane.gate.lines} window={pane.gate.window} />
    </Card>
  );
}

function ViewPanel(props: TaskViewProps & { readonly pane: ViewPaneFrame }) {
  const { pane, frame, fileNames, readerFocused } = props;
  const { view, layout, lines, scroll } = pane;
  const { panel } = layout;
  const state = readerFocused && view === frame.shown.tab ? withReaderFocused(pane.state) : pane.state;
  switch (view) {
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
      return frame.files === undefined ? null : (
        <FilesTab
          files={frame.files}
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
    case 'timing':
      return (
        <Card focused={state.focus === 'panel'} width={panel.width} height={panel.height}>
          <TextViewport
            lines={lines}
            scroll={scroll}
            height={layout.textViewport}
            emptyText={view === 'timing' ? timingEmptyText(state.timingSearch) : EMPTY_TEXT[view]}
            position
          />
        </Card>
      );
  }
}

function paneKey(pane: PaneFrame): string {
  switch (pane.kind) {
    case 'cards':
      return pane.cards[0];
    case 'gate':
      return 'gate';
    case 'view':
      return `view-${pane.view}`;
  }
}

function PanePanel(props: TaskViewProps & { readonly pane: PaneFrame }) {
  const { pane, frame } = props;
  switch (pane.kind) {
    case 'cards':
      return <CardsPanel pane={pane} frame={frame} />;
    case 'gate':
      return <GatePanel pane={pane} focused={frame.shown.focus !== 'tabs'} />;
    case 'view':
      return <ViewPanel {...props} pane={pane} />;
  }
}

/** The full-screen task view: header, tab strip, then each pane of the selected tab in its box. */
export function TaskView(props: TaskViewProps) {
  const { frame, fileNames } = props;
  const { data, panel, panes, shown, tabs } = frame;

  return (
    <Box flexDirection="column" height={panel.y + panel.height} overflow="hidden" flexShrink={0}>
      <TaskViewHeaderView header={data.model.header} width={panel.width} />
      <ViewTabStrip
        tabs={tabs}
        active={shownTabIndex(tabs, shown)}
        fileCount={fileNames.length}
        barFocused={shown.focus === 'tabs'}
        columns={panel.width}
      />
      <Box width={panel.width} height={panel.height} flexShrink={0}>
        {panes.map(pane => (
          <PlacedBox key={paneKey(pane)} box={pane.kind === 'cards' ? pane.panel : pane.layout.panel} within={panel}>
            <PanePanel {...props} pane={pane} />
          </PlacedBox>
        ))}
      </Box>
    </Box>
  );
}
