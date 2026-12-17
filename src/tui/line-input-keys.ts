import { useLayoutEffect, useRef } from 'react';

import type { KeyBindingSet } from './key-binding-set.js';
import type { InputOnlyAction, KeyAction, TextKeyScope } from './key-bindings.js';

import { type DispatchedAction, isDispatchedAction } from './key-actions.js';
import { editLine, isEmptyDraft, isVimLine, type LineEditorState, restartDraft } from './line-editor.js';
import { useTerminalInput } from './terminal/terminal-input.js';

interface LineInputBase {
  /** The keys in effect. */
  readonly keyBindings: KeyBindingSet;
  /** The key table scope the input resolves keys in. */
  readonly scope: TextKeyScope;
  /** Takes keys only when true. */
  readonly active: boolean;
  /** Owned by the caller so it outlives the input. */
  readonly draft: LineEditorState;
  /** Called with each new draft, including the empty one after a send. */
  readonly onDraftChange: (draft: LineEditorState) => void;
  /** `emptySendAction`, and every other action `scope` resolves. */
  readonly onKeyAction: (action: DispatchedAction) => void;
}

interface SendingInput {
  /** The action in `scope` that sends the draft. */
  readonly sendAction: InputOnlyAction;
  /** Dispatched instead when the send key is pressed on an empty draft; without it, that press does nothing. */
  readonly emptySendAction?: DispatchedAction;
  /** Called on the send action with the trimmed text. Returns true when sent, so the draft clears. */
  readonly onSubmit: (text: string) => boolean;
}

/** An input whose text is read from its draft; no key of it sends. */
interface EditOnlyInput {
  readonly sendAction?: undefined;
}

export type LineInputKeys = LineInputBase & (EditOnlyInput | SendingInput);

const LEAVE_ACTIONS: ReadonlySet<KeyAction> = new Set<KeyAction>(['gate-talk-leave', 'leave-prompt', 'nav-back']);

/**
 * Keys of a one-line input: the send action submits, other actions in the scope dispatch, the rest edit the draft. esc
 * goes to the draft first, so a vim line in INSERT takes it before the key table does.
 */
export function useLineInputKeys(request: LineInputKeys): void {
  const { keyBindings, scope, active, draft, onDraftChange, onKeyAction } = request;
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

  const send = ({ emptySendAction, onSubmit }: SendingInput) => {
    if (isEmptyDraft(latest.current)) {
      if (emptySendAction !== undefined) {
        onKeyAction(emptySendAction);
      }

      return;
    }
    if (onSubmit(latest.current.text.trim())) {
      changeDraft(restartDraft(latest.current, ''));
    }
  };

  useTerminalInput(
    {
      onKey: (input, key) => {
        // Ink removes an inactive listener only after the commit, and a key can be read in between.
        if (!active) {
          return;
        }
        const edit = editLine(latest.current, input, key);
        if (key.escape && edit.kind === 'edit') {
          changeDraft(edit.state);

          return;
        }
        const action = keyBindings.resolve(input, key, scope);
        if (request.sendAction !== undefined && action === request.sendAction) {
          send(request);

          return;
        }
        if (action !== undefined && isDispatchedAction(action)) {
          if (LEAVE_ACTIONS.has(action) && isVimLine(latest.current)) {
            changeDraft(restartDraft(latest.current, latest.current.text));
          }
          onKeyAction(action);

          return;
        }
        if (edit.kind === 'edit') {
          changeDraft(edit.state);
        }
      },
    },
    { isActive: active }
  );
}
