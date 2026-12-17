import { useLayoutEffect, useRef } from 'react';

import type { LineEditorState } from './line-editor.js';

export interface LatestDraft {
  /** The draft after every key so far; for key handlers, never during render. */
  readonly read: () => LineEditorState;
  /** Stores the draft for the next key and reports it. */
  readonly change: (next: LineEditorState) => void;
}

/** The newest draft of an input whose caller owns the draft. */
export function useLatestDraft(draft: LineEditorState, onDraftChange: (draft: LineEditorState) => void): LatestDraft {
  // Ink splits one stdin read into several key events that all run before the next render, so each
  // edit must build on the previous event's result, not on the draft this render received.
  const latest = useRef(draft);

  useLayoutEffect(() => {
    latest.current = draft;
  });

  return {
    read: () => latest.current,
    change: next => {
      latest.current = next;
      onDraftChange(next);
    },
  };
}
