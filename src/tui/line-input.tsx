import { type Key, Text } from 'ink';
import { type ReactNode, useState } from 'react';

import { useLatestDraft } from './latest-draft.js';
import {
  draftForMode,
  editBeforeCommand,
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

interface LineInputBase {
  readonly prompt: string;
  readonly onSubmit: (text: string) => void;
  readonly onCancel: () => void;
  /** Called with the untrimmed text after each edit; not after a submit, or an esc that the draft takes. */
  readonly onChange?: (text: string) => void;
  /** Columns of the row; typing past the edge scrolls the text instead of wrapping. */
  readonly width: number;
  /** Dim text after the cursor; a vim line shows its mode instead. */
  readonly hint?: string;
  /** Shown in red before the prompt. */
  readonly error?: string;
  /** What a key does; undefined edits the text. Defaults to enter and escape. */
  readonly commandOf?: (input: string, key: Key) => LineInputCommand | undefined;
}

export interface LineInputProps extends LineInputBase {
  /** Text the input opens with; empty by default. */
  readonly initialText?: string;
  /** How the line takes keys; defaults to emacs, plain typing. */
  readonly editMode?: EditMode;
}

export interface DraftLineInputProps extends LineInputBase {
  /** Owned by the caller. */
  readonly draft: LineEditorState;
  /** Called with each new draft, including the empty one before onSubmit. */
  readonly onDraftChange: (draft: LineEditorState) => void;
}

const SEND_HINT = '  (enter to send, esc to cancel)';

function enterOrEscape(_input: string, key: Key): LineInputCommand | undefined {
  if (key.escape) {
    return 'cancel';
  }

  return key.return ? 'submit' : undefined;
}

/** One-line text entry that keeps its own draft. */
export function LineInput({ initialText = EMPTY_EDITOR.text, editMode = 'emacs', ...row }: LineInputProps): ReactNode {
  const [draft, setDraft] = useState(() => draftForMode(editMode, { text: initialText }));

  return <DraftLineInput {...row} draft={draft} onDraftChange={setDraft} />;
}

/** One-line text entry on the caller's draft: submit clears the line. */
export function DraftLineInput({
  draft,
  onDraftChange,
  prompt,
  onSubmit,
  onCancel,
  onChange,
  width,
  hint = SEND_HINT,
  error,
  commandOf = enterOrEscape,
}: DraftLineInputProps): ReactNode {
  const latest = useLatestDraft(draft, onDraftChange);
  const theme = useTheme();

  useTerminalInput(
    {
      onKey: (input, key) => {
        const early = editBeforeCommand(latest.read(), input, key);
        if (early.kind === 'edit') {
          latest.change(early.state);

          return;
        }
        const command = commandOf(input, key);
        if (command === 'cancel') {
          onCancel();

          return;
        }
        if (command === 'submit') {
          const text = latest.read().text.trim();
          latest.change(restartDraft(latest.read(), ''));
          onSubmit(text);

          return;
        }
        const edit = editLine(latest.read(), input, key);
        if (edit.kind === 'edit') {
          latest.change(edit.state);
          onChange?.(edit.state.text);
        }
      },
    },
    { isActive: true }
  );

  const errorText = error === undefined ? '' : `${error} `;
  const label = `${prompt} `;
  const columns = width - errorText.length - label.length;
  const { before, cursor, after } = inputWindow(draft, columns - (isVimLine(draft) ? MODE_COLUMNS : hint.length));
  const used = before.length + cursor.length + after.length;
  const ending = modeIndicator(draft, columns - used) ?? span(hint, 'dim');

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
