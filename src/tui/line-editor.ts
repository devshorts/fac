import type { Key } from 'ink';

import { span, type Span } from './text/styled-text.js';
import { pressVimKey, startVimLine, type VimKey, type VimLine } from './vim-line.js';

export const EDIT_MODES = ['vim', 'emacs'] as const;
/** How text inputs take keys; emacs is plain typing at the end of the text. */
export type EditMode = (typeof EDIT_MODES)[number];

interface PlainLine {
  readonly text: string;
  readonly mode?: undefined;
}

/** The draft of a one-line input: plain text with the cursor at its end, or a vim line. */
export type LineEditorState = PlainLine | VimLine;

export const EMPTY_EDITOR: LineEditorState = { text: '' };

/** True when the draft has nothing to send: no text, or only whitespace. */
export function isEmptyDraft(draft: LineEditorState): boolean {
  return draft.text.trim().length === 0;
}

export type LineEditorResult =
  { readonly kind: 'edit'; readonly state: LineEditorState } | { readonly kind: 'unhandled' };

const UNHANDLED: LineEditorResult = { kind: 'unhandled' };
const PRINTABLE_CODE_POINT = /^\P{C}$/u;
const MODE_GAP = 2;
const INSERT_LABEL = '-- INSERT --';
const NORMAL_LABEL = '-- NORMAL --';

/** Columns a vim line's mode takes at the right end of its row, the gap before it included. */
export const MODE_COLUMNS = INSERT_LABEL.length + MODE_GAP;

export function isVimLine(state: LineEditorState): state is VimLine {
  return state.mode !== undefined;
}

/** The draft as the edit mode edits it: a plain draft becomes a vim line in INSERT, and a vim line becomes its text. */
export function draftForMode(mode: EditMode, draft: LineEditorState): LineEditorState {
  if (mode === 'emacs') {
    return { text: draft.text };
  }

  return isVimLine(draft) ? draft : startVimLine(draft.text);
}

export interface InputFocus {
  readonly focused: boolean;
  readonly draft: LineEditorState;
}

/** True when the focused input is a vim line in INSERT, so esc goes to NORMAL. */
export function isInserting(inputs: readonly InputFocus[]): boolean {
  return inputs.some(({ focused, draft }) => focused && draft.mode === 'insert');
}

/** A new draft of the same kind: a vim line opens in INSERT with nothing to undo. */
export function restartDraft(draft: LineEditorState, text: string): LineEditorState {
  return draftForMode(isVimLine(draft) ? 'vim' : 'emacs', { text });
}

/** The mode of a vim line at the right end of `columns`, at least MODE_COLUMNS wide; undefined for a plain draft. */
export function modeIndicator(state: LineEditorState, columns: number): Span | undefined {
  if (!isVimLine(state)) {
    return undefined;
  }
  const width = Math.max(columns, MODE_COLUMNS);

  return state.mode === 'insert'
    ? span(INSERT_LABEL.padStart(width), 'green', { bold: true })
    : span(NORMAL_LABEL.padStart(width), 'yellow', { bold: true });
}

function isNavigation(key: Key): boolean {
  return key.return || key.escape || key.tab || key.upArrow || key.downArrow || key.leftArrow || key.rightArrow;
}

function namedVimKey(key: Key): VimKey | undefined {
  if (key.escape) {
    return 'esc';
  }
  if (key.return) {
    return 'enter';
  }
  if (key.backspace || key.delete) {
    return 'backspace';
  }
  if (key.leftArrow) {
    return 'left';
  }

  return key.rightArrow ? 'right' : undefined;
}

/** The vim keys of one key event; none when the event is the caller's. */
function vimKeysOf(line: VimLine, input: string, key: Key): readonly VimKey[] {
  const named = namedVimKey(key);
  if (named !== undefined) {
    return [named];
  }
  // Ink holds a lone ESC for 20 ms and joins it to the next key, so a fast esc then d arrives as alt+d.
  if (line.mode === 'insert' && key.meta && !key.ctrl && PRINTABLE_CODE_POINT.test(input)) {
    return ['esc', { char: input }];
  }
  if (key.ctrl || key.meta || isNavigation(key)) {
    return [];
  }

  return Array.from(input, char => ({ char }));
}

function editVimLine(line: VimLine, input: string, key: Key): LineEditorResult {
  const keys = vimKeysOf(line, input, key);
  if (keys.length === 0) {
    return UNHANDLED;
  }
  let state = line;

  for (const vimKey of keys) {
    const step = pressVimKey(state, vimKey);
    if (step.effect !== 'none') {
      return UNHANDLED;
    }
    state = step.line;
  }

  return { kind: 'edit', state };
}

/**
 * A plain draft takes printable input at its end and loses its last char to backspace/delete. A vim line takes vim keys;
 * enter, and esc in NORMAL, are 'unhandled' there. So is every other key.
 */
export function editLine(state: LineEditorState, input: string, key: Key): LineEditorResult {
  if (isVimLine(state)) {
    return editVimLine(state, input, key);
  }
  if (key.backspace || key.delete) {
    return { kind: 'edit', state: { text: state.text.slice(0, -1) } };
  }
  if (key.ctrl || key.meta || isNavigation(key) || input.length === 0) {
    return UNHANDLED;
  }

  return { kind: 'edit', state: { text: state.text + input } };
}

/** The edit of a key that the draft takes before the key table: esc, when a vim line has a use for it. */
export function editBeforeCommand(state: LineEditorState, input: string, key: Key): LineEditorResult {
  return key.escape ? editLine(state, input, key) : UNHANDLED;
}

/** The text in view, split at the cursor. */
export interface InputWindow {
  readonly before: string;
  /** The character under the cursor; a space at the end of the text. */
  readonly cursor: string;
  readonly after: string;
}

/** The cursor as an offset into the text's UTF-16 units. */
export function cursorOffset(state: LineEditorState): number {
  return isVimLine(state) ? Array.from(state.text).slice(0, state.cursor).join('').length : state.text.length;
}

function splitsPair(text: string, offset: number): boolean {
  return offset > 0 && (text.codePointAt(offset - 1) ?? 0) > 0xff_ff;
}

/** At most max(width, 1) UTF-16 units around the cursor, with no half of a surrogate pair. */
export function inputWindow(state: LineEditorState, width: number): InputWindow {
  const { text } = state;
  const columns = Math.max(width, 1);
  const at = cursorOffset(state);
  const start = Math.min(Math.max(at - Math.floor(columns / 2), 0), Math.max(text.length - (columns - 1), 0));
  const end = start + columns;
  const from = splitsPair(text, start) ? start + 1 : start;
  const to = splitsPair(text, end) ? end - 1 : end;
  const under = String.fromCodePoint(text.codePointAt(at) ?? 0x20);
  const fits = at + under.length <= end;

  return {
    before: text.slice(from, at),
    cursor: fits ? under : ' ',
    after: fits ? text.slice(at + under.length, to) : '',
  };
}
