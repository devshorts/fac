import type { DispatchedAction } from '../key-actions.js';
import type { LineEditorState } from '../line-editor.js';

import { Card } from '../card.js';
import { useKeyBindings } from '../key-bindings-context.js';
import { useLineInputKeys } from '../line-input-keys.js';
import { lineInputLines } from '../line-input-spans.js';
import { BOX_CHROME_ROWS, innerWidth } from '../screen-layout.js';
import { TextViewport } from '../text/text-viewport.js';

export interface ChatInputProps {
  /** Takes keys only when true (focus 'input' and no other mode open). */
  readonly focused: boolean;
  /** The persona of the current stage, named in the placeholder; undefined for command stages. */
  readonly persona: string | undefined;
  /** The draft, owned by the caller so it outlives this component when the tab changes or ? opens. */
  readonly draft: LineEditorState;
  /** Called with each new draft, including EMPTY_EDITOR after a send. */
  readonly onDraftChange: (draft: LineEditorState) => void;
  /** Called on enter with the trimmed text. Returns true when sent, so the input clears; false keeps the text. */
  readonly onSubmit: (text: string) => boolean;
  /** nav-up, nav-down, nav-back, toggle-tools resolved in scope 'input'. */
  readonly onKeyAction: (action: DispatchedAction) => void;
  /** Outer columns of the input box (taskViewPaneBoxes().chatInput.width). */
  readonly width: number;
  /** Outer rows of the input box (taskViewPaneBoxes().chatInput.height). */
  readonly height: number;
}

function idlePlaceholder(focusKey: string | undefined): string {
  return focusKey === undefined ? 'type a message' : `${focusKey} to type a message`;
}

function focusedPlaceholder(persona: string | undefined): string {
  return persona === undefined ? 'type a message' : `type a message to ${persona}`;
}

/** The message input pinned under the Chat history: a cyan round box that shows the end of the draft. */
export function ChatInput(props: ChatInputProps) {
  const { focused, persona, draft, onDraftChange, onSubmit, onKeyAction, width, height } = props;
  const keyBindings = useKeyBindings();
  const textWidth = innerWidth(width);
  const placeholder = focused ? focusedPlaceholder(persona) : idlePlaceholder(keyBindings.firstKey('nav-down', 'tabs'));

  useLineInputKeys({
    keyBindings,
    scope: 'input',
    sendAction: 'send-message',
    active: focused,
    draft,
    onDraftChange,
    onSubmit,
    onKeyAction,
  });

  const rows = height - BOX_CHROME_ROWS;
  const lines = lineInputLines({ text: draft.text, placeholder, focused, width: textWidth, rows });

  return (
    <Card focused width={width} height={height}>
      <TextViewport lines={lines} scroll={0} height={rows} emptyText="" position={false} />
    </Card>
  );
}
