import { useCallback } from 'react';

import type { FactoryAppApi, TaskView } from '../../engine/engine-contracts.js';
import type { RunChatCache } from '../../views/run-chat-cache.js';
import type { DashboardLayout } from '../dashboard/dashboard-layout.js';
import type { LineEditorState } from '../line-editor.js';
import type { GateTalkControl } from './gate-talk-keys.js';

import { conversationBlocks } from '../../views/task-conversation.js';
import { usePolledRead } from '../use-polled-read.js';
import { buildGateTalkPane, conversationScroll, type GateTalkPaneModel } from './gate-talk-layout.js';
import { type GateTalk, useGateTalk } from './use-gate-talk.js';

export interface GateTalkPaneDeps {
  readonly app: Pick<FactoryAppApi, 'inboxEvents'>;
  readonly chats: RunChatCache;
  /** The selected task of the task list; undefined while the task view shows. */
  readonly selected: TaskView | undefined;
  readonly detailShown: boolean;
  readonly layout: Pick<DashboardLayout, 'detailRows' | 'detailWidth'>;
  readonly tick: number;
  /** This render shows a reload. */
  readonly reloaded: boolean;
  readonly draftOf: (taskId: string) => LineEditorState;
  /** `focus` while the detail pane is hidden. */
  readonly onFocusHidden: () => void;
  /** `focus` gives the input the keys of the task. */
  readonly onFocus: (taskId: string) => void;
}

export interface GateTalkPaneState {
  readonly talk: GateTalk;
  /** undefined while the pane is hidden. */
  readonly model: GateTalkPaneModel | undefined;
  readonly control: GateTalkControl;
  /** Scrolls the conversation when a wheel at `row` of the detail pane is over it; false otherwise. */
  wheelAt(row: number, delta: number): boolean;
}

function talkGateOf(selected: TaskView | undefined, detailShown: boolean) {
  return detailShown && selected?.task.status === 'awaiting_gate'
    ? { taskId: selected.task.id, canTalk: selected.canTalk }
    : undefined;
}

/** The conversation and the message input under the gate questions of the task list's detail pane. */
export function useGateTalkPane(deps: GateTalkPaneDeps): GateTalkPaneState {
  const { app, chats, selected, detailShown, layout } = deps;
  const talk = useGateTalk(talkGateOf(selected, detailShown), { reloaded: deps.reloaded });
  const talkView = talk.taskId === undefined ? undefined : selected;

  const readBlocks = useCallback(
    () => (talkView === undefined ? undefined : conversationBlocks(app, { view: talkView, chats })),
    [app, chats, talkView]
  );

  const blocks = usePolledRead(readBlocks, deps.tick);

  const model =
    blocks === undefined || talkView === undefined
      ? undefined
      : buildGateTalkPane({
          blocks,
          draft: deps.draftOf(talkView.task.id),
          scroll: talk.scroll,
          detailRows: layout.detailRows,
          width: layout.detailWidth,
        });

  const scrollBy = (delta: number) => {
    if (model !== undefined) {
      talk.scrollTo(conversationScroll(model.window, delta));
    }
  };

  const control: GateTalkControl = {
    shown: talkView !== undefined,
    noAgent: detailShown && talkView === undefined,
    focus: () => {
      if (!detailShown) {
        deps.onFocusHidden();

        return;
      }
      if (selected === undefined) {
        return;
      }
      deps.onFocus(selected.task.id);
      talk.focus(selected.task.id);
    },
    scrollBy,
    leave: () => {
      talk.leave();
    },
  };

  return {
    talk,
    model,
    control,
    wheelAt: (row, delta) => {
      if (model === undefined || model.lines.length === 0 || row < model.layout.questionRows) {
        return false;
      }
      scrollBy(delta);

      return true;
    },
  };
}
