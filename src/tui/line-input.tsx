import { Text } from 'ink';
import { useState } from 'react';

import { EMPTY_EDITOR, editLine, visibleInputText } from './line-editor.js';
import { useTerminalInput } from './terminal/terminal-input.js';
import { toneColor } from './text/theme.js';

export interface LineInputProps {
  readonly prompt: string;
  readonly onSubmit: (text: string) => void;
  readonly onCancel: () => void;
  /** Columns of the row; typing past the edge scrolls the text instead of wrapping. */
  readonly width: number;
  /** Dim text after the cursor. */
  readonly hint?: string;
  /** Shown in red before the prompt. */
  readonly error?: string;
}

const SEND_HINT = '  (enter to send, esc to cancel)';

/** One-line text entry: enter submits and clears the line, escape cancels. */
export function LineInput({ prompt, onSubmit, onCancel, width, hint = SEND_HINT, error }: LineInputProps) {
  const [editor, setEditor] = useState(EMPTY_EDITOR);

  useTerminalInput(
    {
      onKey: (input, key) => {
        if (key.escape) {
          onCancel();
          return;
        }
        if (key.return) {
          setEditor(EMPTY_EDITOR);
          onSubmit(editor.text.trim());
          return;
        }
        setEditor((current) => {
          const result = editLine(current, input, key);
          return result.kind === 'edit' ? result.state : current;
        });
      },
    },
    { isActive: true },
  );

  const errorText = error === undefined ? '' : `${error} `;
  const label = `${prompt} `;
  const room = width - errorText.length - label.length - hint.length;
  return (
    <Text>
      {errorText.length > 0 && <Text color={toneColor('red')}>{errorText}</Text>}
      <Text color={toneColor('cyan')}>{label}</Text>
      <Text color={toneColor('text')}>{visibleInputText(editor.text, room)}</Text>
      <Text inverse> </Text>
      <Text color={toneColor('dim')}>{hint}</Text>
    </Text>
  );
}
