import { useState } from 'react';

import { Card } from '../card.js';
import type { DispatchedAction } from '../key-actions.js';
import { resolveKeyAction } from '../key-bindings.js';
import { EMPTY_EDITOR, editLine, visibleInputText } from '../line-editor.js';
import { CHAT_INPUT_ROWS, innerWidth } from '../screen-layout.js';
import { useTerminalInput } from '../terminal/terminal-input.js';
import { StyledLineText } from '../text/styled-line.js';
import { span, type Span } from '../text/styled-text.js';

export interface ChatInputProps {
  /** Takes keys only when true (focus 'input' and no other mode open). */
  readonly focused: boolean;
  /** The persona of the current stage, named in the placeholder; undefined for command stages. */
  readonly persona: string | undefined;
  /** Called on enter with the trimmed text. Returns true when sent, so the input clears; false keeps the text. */
  readonly onSubmit: (text: string) => boolean;
  /** nav-up, nav-down, nav-back, toggle-tools resolved in scope 'input'. */
  readonly onKeyAction: (action: DispatchedAction) => void;
  /** Outer columns of the input box (taskViewPaneBoxes().chatInput.width). */
  readonly width: number;
}

const PROMPT = '> ';

function inputSpans(request: { text: string; placeholder: string; focused: boolean; width: number }): Span[] {
  const room = Math.max(request.width - PROMPT.length, 0);
  const cursor = request.focused ? [span(' ', 'ink', { background: 'cyan' })] : [];
  if (request.text.length === 0) {
    return [span(PROMPT, 'cyan'), ...cursor, span(request.placeholder.slice(0, Math.max(room - 1, 0)), 'dim')];
  }
  const shown = visibleInputText(request.text, request.focused ? room : room + 1);
  return [span(PROMPT, 'cyan'), span(shown, 'text'), ...cursor];
}

/** The message input pinned under the Chat history: a cyan round box that never grows past three rows. */
function placeholderText(focused: boolean, persona: string | undefined): string {
  if (!focused) return 'down to type a message';
  return persona === undefined ? 'type a message' : `type a message to ${persona}`;
}

export function ChatInput({ focused, persona, onSubmit, onKeyAction, width }: ChatInputProps) {
  const textWidth = innerWidth(width);
  const placeholder = placeholderText(focused, persona);
  const [editor, setEditor] = useState(EMPTY_EDITOR);

  useTerminalInput(
    {
      onKey: (input, key) => {
        const action = resolveKeyAction(input, key, 'input');
        if (action === 'send-message') {
          const text = editor.text.trim();
          if (text.length > 0 && onSubmit(text)) setEditor(EMPTY_EDITOR);
          return;
        }
        if (action !== undefined) {
          onKeyAction(action);
          return;
        }
        const result = editLine(editor, input, key);
        if (result.kind === 'edit') setEditor(result.state);
      },
    },
    { isActive: focused },
  );

  return (
    <Card focused width={width} height={CHAT_INPUT_ROWS}>
      <StyledLineText line={{ spans: inputSpans({ text: editor.text, placeholder, focused, width: textWidth }) }} />
    </Card>
  );
}
