import { useRef } from 'react';

import { isDispatchedAction, type DispatchedAction } from '../key-actions.js';
import { resolveKeyAction } from '../key-bindings.js';
import { EMPTY_EDITOR, editLine, type LineEditorState } from '../line-editor.js';
import { useTerminalInput } from '../terminal/terminal-input.js';

export interface DetailPromptInput {
  /** Takes keys only while the prompt is focused and no other mode is open. */
  readonly active: boolean;
  /** Owned by the caller so it survives selection changes. */
  readonly draft: LineEditorState;
  readonly onDraftChange: (draft: LineEditorState) => void;
  /** Called on enter with the trimmed text. Returns true when sent, so the draft clears. */
  readonly onSubmit: (text: string) => boolean;
  /** up, down and leave-prompt resolved in scope 'prompt'. */
  readonly onKeyAction: (action: DispatchedAction) => void;
}

/** Keys of the dashboard prompt: enter sends, the 'prompt' scope keys dispatch, everything else edits the draft. */
export function useDetailPromptInput({ active, draft, onDraftChange, onSubmit, onKeyAction }: DetailPromptInput): void {
  // Ink splits one stdin read into several key events that all run before the next render, so each
  // edit must build on the previous event's result, not on the draft this render received.
  const latest = useRef(draft);
  latest.current = draft;

  const changeDraft = (next: LineEditorState) => {
    latest.current = next;
    onDraftChange(next);
  };

  useTerminalInput(
    {
      onKey: (input, key) => {
        const action = resolveKeyAction(input, key, 'prompt');
        if (action === 'send-prompt') {
          const text = latest.current.text.trim();
          if (text.length > 0 && onSubmit(text)) changeDraft(EMPTY_EDITOR);
          return;
        }
        if (action !== undefined && isDispatchedAction(action)) {
          onKeyAction(action);
          return;
        }
        const result = editLine(latest.current, input, key);
        if (result.kind === 'edit') changeDraft(result.state);
      },
    },
    { isActive: active },
  );
}
