import { type Key, Text } from 'ink';
import { useRef, useState } from 'react';

import { editLine, EMPTY_EDITOR, type LineEditorState, visibleInputText } from './line-editor.js';
import { useTerminalInput } from './terminal/terminal-input.js';
import { useTheme } from './text/theme.js';

export type LineInputCommand = 'cancel' | 'submit';

export interface LineInputProps {
  readonly prompt: string;
  readonly onSubmit: (text: string) => void;
  readonly onCancel: () => void;
  /** Called with the untrimmed text after each edit; not after a submit. */
  readonly onChange?: (text: string) => void;
  /** Text the input opens with; empty by default. */
  readonly initialText?: string;
  /** Columns of the row; typing past the edge scrolls the text instead of wrapping. */
  readonly width: number;
  /** Dim text after the cursor. */
  readonly hint?: string;
  /** Shown in red before the prompt. */
  readonly error?: string;
  /** What a key does; undefined edits the text. Defaults to enter and escape. */
  readonly commandOf?: (input: string, key: Key) => LineInputCommand | undefined;
}

const SEND_HINT = '  (enter to send, esc to cancel)';

function enterOrEscape(_input: string, key: Key): LineInputCommand | undefined {
  if (key.escape) {
    return 'cancel';
  }

  return key.return ? 'submit' : undefined;
}

/** One-line text entry: submit clears the line. */
export function LineInput({
  prompt,
  onSubmit,
  onCancel,
  onChange,
  initialText = EMPTY_EDITOR.text,
  width,
  hint = SEND_HINT,
  error,
  commandOf = enterOrEscape,
}: LineInputProps) {
  const [editor, setEditor] = useState<LineEditorState>({ text: initialText });
  // Ink can run several key events before the next render, so each one builds on the previous result.
  const latest = useRef(editor);
  const theme = useTheme();

  const changeEditor = (next: LineEditorState) => {
    latest.current = next;
    setEditor(next);
  };

  useTerminalInput(
    {
      onKey: (input, key) => {
        const command = commandOf(input, key);
        if (command === 'cancel') {
          onCancel();

          return;
        }
        if (command === 'submit') {
          const text = latest.current.text.trim();
          changeEditor(EMPTY_EDITOR);
          onSubmit(text);

          return;
        }

        const result = editLine(latest.current, input, key);
        if (result.kind === 'edit') {
          changeEditor(result.state);
          onChange?.(result.state.text);
        }
      },
    },
    { isActive: true }
  );

  const errorText = error === undefined ? '' : `${error} `;
  const label = `${prompt} `;
  const room = width - errorText.length - label.length - hint.length;

  return (
    <Text>
      {errorText.length > 0 && <Text {...theme.text('red')}>{errorText}</Text>}
      <Text {...theme.text('cyan')}>{label}</Text>
      <Text {...theme.text('text')}>{visibleInputText(editor.text, room)}</Text>
      <Text inverse> </Text>
      <Text {...theme.text('dim')}>{hint}</Text>
    </Text>
  );
}
