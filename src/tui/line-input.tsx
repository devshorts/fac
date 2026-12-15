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
}

const HINT = '  (enter to send, esc to cancel)';

/** One-line text entry: enter submits, escape cancels. */
export function LineInput({ prompt, onSubmit, onCancel, width }: LineInputProps) {
  const [editor, setEditor] = useState(EMPTY_EDITOR);

  useTerminalInput(
    {
      onKey: (input, key) => {
        if (key.escape) {
          onCancel();
          return;
        }
        if (key.return) {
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

  const label = `${prompt} `;
  const room = width - label.length - HINT.length;
  return (
    <Text>
      <Text color={toneColor('cyan')}>{label}</Text>
      <Text color={toneColor('text')}>{visibleInputText(editor.text, room)}</Text>
      <Text inverse> </Text>
      <Text color={toneColor('dim')}>{HINT}</Text>
    </Text>
  );
}
