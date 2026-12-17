import { type Key, Text } from 'ink';
import { useRef, useState } from 'react';

import {
  draftForMode,
  editLine,
  type EditMode,
  EMPTY_EDITOR,
  inputWindow,
  isVimLine,
  type LineEditorState,
  MODE_COLUMNS,
  modeIndicator,
  restartDraft,
} from './line-editor.js';
import { useTerminalInput } from './terminal/terminal-input.js';
import { span } from './text/styled-text.js';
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
  /** How the line takes keys; defaults to emacs, plain typing. */
  readonly editMode?: EditMode;
  /** Called when the vim mode of the line changes. */
  readonly onModeChange?: (mode: LineEditorState['mode']) => void;
  /** Dim text after the cursor; a vim line shows its mode instead. */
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
  editMode = 'emacs',
  onModeChange,
  hint = SEND_HINT,
  error,
  commandOf = enterOrEscape,
}: LineInputProps) {
  const [editor, setEditor] = useState(() => draftForMode(editMode, { text: initialText }));
  // Ink runs every key event of one stdin read before the next render, so each key reads the newest draft here.
  const latest = useRef(editor);
  const theme = useTheme();

  const changeEditor = (next: LineEditorState) => {
    const modeChanged = next.mode !== latest.current.mode;
    latest.current = next;
    setEditor(next);
    if (modeChanged) {
      onModeChange?.(next.mode);
    }
  };

  useTerminalInput(
    {
      onKey: (input, key) => {
        const edit = editLine(latest.current, input, key);
        if (key.escape && edit.kind === 'edit') {
          changeEditor(edit.state);

          return;
        }
        const command = commandOf(input, key);
        if (command === 'cancel') {
          onCancel();

          return;
        }
        if (command === 'submit') {
          const text = latest.current.text.trim();
          changeEditor(restartDraft(latest.current, ''));
          onSubmit(text);

          return;
        }
        if (edit.kind === 'edit') {
          changeEditor(edit.state);
          onChange?.(edit.state.text);
        }
      },
    },
    { isActive: true }
  );

  const errorText = error === undefined ? '' : `${error} `;
  const label = `${prompt} `;
  const columns = width - errorText.length - label.length;
  const { before, cursor, after } = inputWindow(editor, columns - (isVimLine(editor) ? MODE_COLUMNS : hint.length));
  const used = before.length + cursor.length + after.length;
  const ending = modeIndicator(editor, columns - used) ?? span(hint, 'dim');

  return (
    <Text>
      {errorText.length > 0 && <Text {...theme.text('red')}>{errorText}</Text>}
      <Text {...theme.text('cyan')}>{label}</Text>
      <Text {...theme.text('text')}>{before}</Text>
      <Text inverse>{cursor}</Text>
      <Text {...theme.text('text')}>{after}</Text>
      <Text {...theme.text(ending.tone)} bold={ending.bold === true}>
        {ending.text}
      </Text>
    </Text>
  );
}
