import type { Key } from 'ink';

export interface LineEditorState {
  readonly text: string;
}

export const EMPTY_EDITOR: LineEditorState = { text: '' };

/** True when the draft has nothing to send: no text, or only whitespace. */
export function isEmptyDraft(draft: LineEditorState): boolean {
  return draft.text.trim().length === 0;
}

export type LineEditorResult =
  { readonly kind: 'edit'; readonly state: LineEditorState } | { readonly kind: 'unhandled' };

const UNHANDLED: LineEditorResult = { kind: 'unhandled' };

function isNavigation(key: Key): boolean {
  return key.return || key.escape || key.tab || key.upArrow || key.downArrow || key.leftArrow || key.rightArrow;
}

/** Printable input appends; backspace/delete removes the last char; everything else is 'unhandled'. */
export function editLine(state: LineEditorState, input: string, key: Key): LineEditorResult {
  if (key.backspace || key.delete) {
    return { kind: 'edit', state: { text: state.text.slice(0, -1) } };
  }
  if (key.ctrl || key.meta || isNavigation(key) || input.length === 0) {
    return UNHANDLED;
  }

  return { kind: 'edit', state: { text: state.text + input } };
}

/** The tail of `text` that fits `width - 1` columns (one cell is left for the cursor). */
export function visibleInputText(text: string, width: number): string {
  const room = Math.max(width - 1, 0);

  return room === 0 ? '' : text.slice(-room);
}
