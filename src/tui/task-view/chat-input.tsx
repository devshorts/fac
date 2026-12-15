import { Card } from '../card.js';
import type { DispatchedAction } from '../key-actions.js';
import { useKeyBindings } from '../key-bindings-context.js';
import type { LineEditorState } from '../line-editor.js';
import { useLineInputKeys } from '../line-input-keys.js';
import { lineInputSpans } from '../line-input-spans.js';
import { CHAT_INPUT_ROWS, innerWidth } from '../screen-layout.js';
import { StyledLineText } from '../text/styled-line.js';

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
}

/** The message input pinned under the Chat history: a cyan round box that never grows past three rows. */
function placeholderText(focused: boolean, persona: string | undefined): string {
  if (!focused) return 'down to type a message';
  return persona === undefined ? 'type a message' : `type a message to ${persona}`;
}

export function ChatInput({ focused, persona, draft, onDraftChange, onSubmit, onKeyAction, width }: ChatInputProps) {
  const keyBindings = useKeyBindings();
  const textWidth = innerWidth(width);
  const placeholder = placeholderText(focused, persona);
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

  return (
    <Card focused width={width} height={CHAT_INPUT_ROWS}>
      <StyledLineText line={{ spans: lineInputSpans({ text: draft.text, placeholder, focused, width: textWidth }) }} />
    </Card>
  );
}
