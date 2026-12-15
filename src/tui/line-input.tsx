import { Text, useInput } from 'ink';
import { useState } from 'react';

export interface LineInputProps {
  readonly prompt: string;
  readonly onSubmit: (text: string) => void;
  readonly onCancel: () => void;
}

/** One-line text entry: enter submits, escape cancels. */
export function LineInput({ prompt, onSubmit, onCancel }: LineInputProps) {
  const [text, setText] = useState('');

  useInput((input, key) => {
    if (key.escape) {
      onCancel();
      return;
    }
    if (key.return) {
      onSubmit(text.trim());
      return;
    }
    if (key.backspace || key.delete) {
      setText((current) => current.slice(0, -1));
      return;
    }
    if (!key.ctrl && !key.meta && input.length > 0) {
      setText((current) => current + input);
    }
  });

  return (
    <Text>
      <Text color="cyan">{`${prompt} `}</Text>
      <Text>{text}</Text>
      <Text inverse> </Text>
      <Text dimColor>  (enter to send, esc to cancel)</Text>
    </Text>
  );
}
