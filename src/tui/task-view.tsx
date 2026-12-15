import { Box, Text } from 'ink';
import type { ReactNode } from 'react';

import { OverviewTab } from './overview-tab.js';
import { TextViewport } from './text-viewport.js';
import type { StyledLine, TaskViewModel } from './task-view-model.js';
import { VIEW_VIEWPORT_LINES, type ViewState, type ViewTab } from './task-view-state.js';
import { ViewTabStrip } from './view-tab-strip.js';

export interface TaskViewProps {
  readonly model: TaskViewModel;
  readonly tabs: readonly ViewTab[];
  /** Resolved against `tabs`. */
  readonly state: ViewState;
  /** Lines of the active text tab (everything but Overview). */
  readonly lines: readonly StyledLine[];
  /** First visible line, already clamped. */
  readonly scroll: number;
  /** The message input while typing on the Chat tab; otherwise the Chat tab shows a hint. */
  readonly chatInput: ReactNode;
}

const EMPTY_TEXT: Record<Exclude<ViewTab['kind'], 'overview'>, string> = {
  chat: 'Nothing said yet.',
  brief: 'Empty file.',
  file: 'Empty file.',
  log: 'No output yet.',
};

function TaskViewHeader({ model }: { readonly model: TaskViewModel }) {
  const { header } = model;
  return (
    <>
      <Text bold wrap="truncate-end">
        {header.title}
      </Text>
      <Text dimColor wrap="truncate-end">
        {header.facts}
      </Text>
      {header.session === undefined ? null : (
        <Text dimColor wrap="truncate-end">
          {header.session}
        </Text>
      )}
      {header.waiting === undefined ? null : (
        <Text bold color="yellow" wrap="truncate-end">{`Waiting on you: ${header.waiting}`}</Text>
      )}
    </>
  );
}

function ChatInputLine({ input }: { readonly input: ReactNode }) {
  return input ?? <Text dimColor>{'> t to type a message to the agent'}</Text>;
}

/** The full-screen task view: header, tab strip, then the active tab. */
export function TaskView({ model, tabs, state, lines, scroll, chatInput }: TaskViewProps) {
  const { tab } = state;
  return (
    <Box flexDirection="column" borderStyle="round" paddingX={1}>
      <TaskViewHeader model={model} />
      <ViewTabStrip tabs={tabs} active={tab} />
      {tab.kind === 'overview' ? (
        <OverviewTab model={model} link={state.link} />
      ) : (
        <TextViewport lines={lines} scroll={scroll} height={VIEW_VIEWPORT_LINES} emptyText={EMPTY_TEXT[tab.kind]} />
      )}
      {tab.kind === 'chat' ? <ChatInputLine input={chatInput} /> : null}
    </Box>
  );
}
