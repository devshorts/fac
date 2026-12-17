import type { DispatchedAction } from '../key-actions.js';
import type { TextKeyScope } from '../key-bindings.js';
import type { LineEditorState } from '../line-editor.js';

import { Card } from '../card.js';
import { useKeyBindings } from '../key-bindings-context.js';
import { useLineInputKeys } from '../line-input-keys.js';
import { lineInputLines } from '../line-input-spans.js';
import { BRIEF_PROMPT_HINT } from '../prompt-route.js';
import { BOX_CHROME_ROWS, innerWidth } from '../screen-layout.js';
import { TextViewport } from '../text/text-viewport.js';

export interface ChatInputProps {
  /** Where it resolves its keys: the Chat tab, or under the gate questions on the dashboard. */
  readonly scope: Extract<TextKeyScope, 'gate-talk' | 'input'>;
  /** Takes keys only when true. */
  readonly focused: boolean;
  /** Cyan border. */
  readonly accent: boolean;
  /** The key that gives the input the keys, named in the idle placeholder; undefined when none does. */
  readonly focusKey: string | undefined;
  /** messageRecipients, named in the placeholder; undefined for a stage without personas. */
  readonly persona: string | undefined;
  /** The text goes to the brief agent, so the placeholder is BRIEF_PROMPT_HINT. */
  readonly updatesBrief: boolean;
  /** The draft, owned by the caller so it outlives this component when the tab changes or ? opens. */
  readonly draft: LineEditorState;
  /** Called with each new draft, including the empty one after a send. */
  readonly onDraftChange: (draft: LineEditorState) => void;
  /** Called on enter with the trimmed text. Returns true when sent, so the input clears; false keeps the text. */
  readonly onSubmit: (text: string) => boolean;
  /** Every action but the send that `scope` resolves. */
  readonly onKeyAction: (action: DispatchedAction) => void;
  /** Outer columns of the input box. */
  readonly width: number;
  /** Outer rows of the input box. */
  readonly height: number;
}

type Destination = Pick<ChatInputProps, 'persona' | 'updatesBrief'>;

function idlePlaceholder({ updatesBrief }: Destination, focusKey: string | undefined): string {
  const hint = updatesBrief ? BRIEF_PROMPT_HINT : 'type a message';

  return focusKey === undefined ? hint : `${focusKey} to ${hint}`;
}

function focusedPlaceholder({ persona, updatesBrief }: Destination): string {
  if (updatesBrief) {
    return BRIEF_PROMPT_HINT;
  }

  return persona === undefined ? 'type a message' : `type a message to ${persona}`;
}

/** The message input pinned under a conversation: a round box that shows the end of the draft. */
export function ChatInput(props: ChatInputProps) {
  const { scope, focused, accent, focusKey, draft, onDraftChange, onSubmit, onKeyAction, width, height } = props;
  const keyBindings = useKeyBindings();
  const textWidth = innerWidth(width);

  const placeholder = focused ? focusedPlaceholder(props) : idlePlaceholder(props, focusKey);

  useLineInputKeys({
    keyBindings,
    scope,
    sendAction: 'send-message',
    active: focused,
    draft,
    onDraftChange,
    onSubmit,
    onKeyAction,
  });

  const rows = height - BOX_CHROME_ROWS;
  const lines = lineInputLines({ ...draft, placeholder, focused, width: textWidth, rows });

  return (
    <Card focused={accent} width={width} height={height}>
      <TextViewport lines={lines} scroll={0} height={rows} emptyText="" position={false} />
    </Card>
  );
}
