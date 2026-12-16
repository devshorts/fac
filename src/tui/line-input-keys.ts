import { useLayoutEffect, useRef } from 'react';

import type { KeyBindingSet } from './key-binding-set.js';
import type { InputOnlyAction, TextKeyScope } from './key-bindings.js';

import { type DispatchedAction, isDispatchedAction } from './key-actions.js';
import { editLine, EMPTY_EDITOR, isEmptyDraft, type LineEditorState } from './line-editor.js';
import { useTerminalInput } from './terminal/terminal-input.js';

export interface LineInputKeys {
  /** The keys in effect. */
  readonly keyBindings: KeyBindingSet;
  /** The key table scope the input resolves keys in. */
  readonly scope: TextKeyScope;
  /** The action in `scope` that sends the draft. */
  readonly sendAction: InputOnlyAction;
  /** Dispatched instead when the send key is pressed on an empty draft; without it, that press does nothing. */
  readonly emptySendAction?: DispatchedAction;
  /** Takes keys only when true. */
  readonly active: boolean;
  /** Owned by the caller so it outlives the input. */
  readonly draft: LineEditorState;
  /** Called with each new draft, including EMPTY_EDITOR after a send. */
  readonly onDraftChange: (draft: LineEditorState) => void;
  /** Called on the send action with the trimmed text. Returns true when sent, so the draft clears. */
  readonly onSubmit: (text: string) => boolean;
  /** `emptySendAction`, and every other action `scope` resolves. */
  readonly onKeyAction: (action: DispatchedAction) => void;
}

/** Keys of a one-line input: the send action submits, other actions in the scope dispatch, the rest edit the draft. */
export function useLineInputKeys({
  keyBindings,
  scope,
  sendAction,
  emptySendAction,
  active,
  draft,
  onDraftChange,
  onSubmit,
  onKeyAction,
}: LineInputKeys): void {
  // Ink splits one stdin read into several key events that all run before the next render, so each
  // edit must build on the previous event's result, not on the draft this render received.
  const latest = useRef(draft);

  useLayoutEffect(() => {
    latest.current = draft;
  });

  const changeDraft = (next: LineEditorState) => {
    latest.current = next;
    onDraftChange(next);
  };

  const send = () => {
    if (isEmptyDraft(latest.current)) {
      if (emptySendAction !== undefined) {
        onKeyAction(emptySendAction);
      }

      return;
    }
    if (onSubmit(latest.current.text.trim())) {
      changeDraft(EMPTY_EDITOR);
    }
  };

  useTerminalInput(
    {
      onKey: (input, key) => {
        const action = keyBindings.resolve(input, key, scope);
        if (action === sendAction) {
          send();

          return;
        }
        if (action !== undefined && isDispatchedAction(action)) {
          onKeyAction(action);

          return;
        }
        const result = editLine(latest.current, input, key);
        if (result.kind === 'edit') {
          changeDraft(result.state);
        }
      },
    },
    { isActive: active }
  );
}
