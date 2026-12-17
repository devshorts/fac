import type { ReactNode } from 'react';

import { ScrolledText } from '../text/scrolled-text.js';
import { TextViewport } from '../text/text-viewport.js';
import { type GateTalkPaneModel, gateTalkTextLines } from './gate-talk-layout.js';

export interface GateTalkPaneProps {
  readonly model: GateTalkPaneModel;
  /** Text columns of the detail pane. */
  readonly width: number;
  /** The message input, model.layout.inputRows tall. */
  readonly input: ReactNode;
}

/** What talking does, the conversation and the message input, drawn under the gate questions. */
export function GateTalkPane({ model, width, input }: GateTalkPaneProps) {
  const { layout, lines, window } = model;

  return (
    <>
      <TextViewport
        lines={gateTalkTextLines(width)}
        scroll={0}
        height={layout.textRows}
        emptyText=""
        position={false}
      />
      {layout.conversationRows > 0 ? <ScrolledText lines={lines} window={window} /> : null}
      {input}
    </>
  );
}
