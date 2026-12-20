import type { ReactNode } from 'react';

import type { TaskView } from '../../engine/engine-contracts.js';
import type { GateTalkPaneState } from './use-gate-talk-pane.js';

import { FOLLOW } from '../task-view/task-view-state.js';
import { GateTalkPane } from './gate-talk-pane.js';

/** Where the message input under the gate questions goes. */
export interface TalkInputPlace {
  readonly view: TaskView;
  /** Outer rows of the input. */
  readonly height: number;
  /** The input has the keys. */
  readonly accent: boolean;
  /** Call after a send: the conversation follows its end. */
  readonly onSent: () => void;
}

interface GateTalkDetailProps {
  readonly pane: GateTalkPaneState;
  /** The selected task, which the pane talks to. */
  readonly view: TaskView | undefined;
  /** Text columns of the detail pane. */
  readonly width: number;
  readonly input: (place: TalkInputPlace) => ReactNode;
}

/** The talk pane under the gate questions, with the input `input` draws; nothing while the pane is hidden. */
export function GateTalkDetail({ pane, view, width, input }: GateTalkDetailProps): ReactNode {
  const { model, talk } = pane;
  if (model === undefined || view === undefined) {
    return null;
  }

  const drawn = input({
    view,
    height: model.layout.inputRows,
    accent: talk.active,
    onSent: () => {
      talk.scrollTo(FOLLOW);
    },
  });

  return <GateTalkPane model={model} width={width} input={drawn} />;
}
