import { describe, expect, it } from 'vitest';

import { inkKey } from '../testing/ink-key.js';
import {
  draftForMode,
  editBeforeCommand,
  editLine,
  EMPTY_EDITOR,
  inputWindow,
  isInserting,
  type LineEditorState,
  modeIndicator,
  restartDraft,
} from './line-editor.js';
import { startVimLine, type VimLine } from './vim-line.js';

const LONE_SURROGATE = /\p{Surrogate}/u;

function normalAt(text: string, cursor: number, pending?: 'c' | 'd'): VimLine {
  return { mode: 'normal', text, cursor, undo: [], pending };
}

function edited(state: LineEditorState, input: string, key: Parameters<typeof inkKey>[0] = {}): LineEditorState {
  const result = editLine(state, input, inkKey(key));
  if (result.kind === 'unhandled') {
    throw new Error(`${input} was not handled`);
  }

  return result.state;
}

describe('editBeforeCommand', () => {
  it('takes esc from a vim line in INSERT', () => {
    const result = editBeforeCommand(startVimLine('abc'), '', inkKey({ escape: true }));

    expect(result).toMatchObject({ kind: 'edit', state: { mode: 'normal', text: 'abc' } });
  });

  it('takes esc to drop a waiting operator', () => {
    const result = editBeforeCommand(normalAt('a', 0, 'd'), '', inkKey({ escape: true }));

    expect(result).toEqual({ kind: 'edit', state: normalAt('a', 0) });
  });

  it.each([
    { name: 'esc in NORMAL', state: normalAt('a', 0), input: '', key: { escape: true } },
    { name: 'esc on a plain draft', state: { text: 'a' }, input: '', key: { escape: true } },
    { name: 'a letter in INSERT', state: startVimLine('a'), input: 'x', key: {} },
    { name: 'enter in INSERT', state: startVimLine('a'), input: '', key: { return: true } },
  ])('leaves $name to the key table', ({ state, input, key }) => {
    expect(editBeforeCommand(state, input, inkKey(key))).toEqual({ kind: 'unhandled' });
  });
});

describe('isInserting', () => {
  const insert = startVimLine('a');
  const normal = normalAt('a', 0);

  it.each([
    { name: 'a focused line in INSERT', inputs: [{ focused: true, draft: insert }], expected: true },
    { name: 'an unfocused line in INSERT', inputs: [{ focused: false, draft: insert }], expected: false },
    { name: 'a focused line in NORMAL', inputs: [{ focused: true, draft: normal }], expected: false },
    { name: 'a focused plain draft', inputs: [{ focused: true, draft: EMPTY_EDITOR }], expected: false },
    {
      name: 'an unfocused line in INSERT beside a focused one in NORMAL',
      inputs: [
        { focused: false, draft: insert },
        { focused: true, draft: normal },
      ],
      expected: false,
    },
  ])('is $expected for $name', ({ inputs, expected }) => {
    expect(isInserting(inputs)).toBe(expected);
  });
});

describe('editLine', () => {
  it.each([
    {
      name: 'appends printable input',
      text: 'ab',
      input: 'c',
      key: {},
      expected: { kind: 'edit', state: { text: 'abc' } },
    },
    {
      name: 'appends pasted text',
      text: '',
      input: 'keep it',
      key: {},
      expected: { kind: 'edit', state: { text: 'keep it' } },
    },
    {
      name: 'backspace removes the last char',
      text: 'abc',
      input: '',
      key: { backspace: true },
      expected: { kind: 'edit', state: { text: 'ab' } },
    },
    {
      name: 'delete removes the last char',
      text: 'abc',
      input: '',
      key: { delete: true },
      expected: { kind: 'edit', state: { text: 'ab' } },
    },
    {
      name: 'backspace on empty stays empty',
      text: '',
      input: '',
      key: { backspace: true },
      expected: { kind: 'edit', state: { text: '' } },
    },
    { name: 'enter is unhandled', text: 'a', input: '', key: { return: true }, expected: { kind: 'unhandled' } },
    { name: 'esc is unhandled', text: 'a', input: '', key: { escape: true }, expected: { kind: 'unhandled' } },
    { name: 'tab is unhandled', text: 'a', input: '\t', key: { tab: true }, expected: { kind: 'unhandled' } },
    { name: 'arrows are unhandled', text: 'a', input: '', key: { upArrow: true }, expected: { kind: 'unhandled' } },
    { name: 'ctrl keys are unhandled', text: 'a', input: 'u', key: { ctrl: true }, expected: { kind: 'unhandled' } },
    { name: 'meta keys are unhandled', text: 'a', input: 'b', key: { meta: true }, expected: { kind: 'unhandled' } },
  ])('$name', ({ text, input, key, expected }) => {
    expect(editLine({ text }, input, inkKey(key))).toEqual(expected);
  });

  it('starts empty', () => {
    expect(EMPTY_EDITOR).toEqual({ text: '' });
  });
});

describe('editLine on a vim line', () => {
  it('types at the cursor and moves it with the arrows', () => {
    const typed = edited(startVimLine(''), 'helo');
    const moved = edited(typed, '', { leftArrow: true });

    expect(edited(moved, 'l')).toMatchObject({ mode: 'insert', text: 'hello', cursor: 4 });
    expect(edited(moved, '', { rightArrow: true })).toMatchObject({ text: 'helo', cursor: 4 });
  });

  it.each([{ backspace: true }, { delete: true }])('deletes before the cursor with %j', key => {
    const moved = edited(startVimLine('abc'), '', { leftArrow: true });

    expect(edited(moved, '', key)).toMatchObject({ text: 'ac', cursor: 1 });
  });

  it('goes to NORMAL on esc and runs every command of one read', () => {
    const normal = edited(startVimLine('hello world'), '', { escape: true });

    expect(normal).toMatchObject({ mode: 'normal', cursor: 10 });
    expect(edited(normal, '0dw')).toMatchObject({ mode: 'normal', text: 'world', cursor: 0 });
  });

  it.each([
    { input: 'd', expected: { mode: 'normal', text: 'hello world', cursor: 10, pending: 'd' } },
    { input: '0', expected: { mode: 'normal', text: 'hello world', cursor: 0 } },
    { input: '$', expected: { mode: 'normal', text: 'hello world', cursor: 10 } },
  ])('reads alt+$input in INSERT as esc, then $input', ({ input, expected }) => {
    expect(edited(startVimLine('hello world'), input, { meta: true })).toMatchObject(expected);
  });

  it.each([
    { name: 'enter in INSERT', state: startVimLine('a'), input: '', key: { return: true } },
    { name: 'enter in NORMAL', state: normalAt('a', 0), input: '', key: { return: true } },
    { name: 'esc in NORMAL', state: normalAt('a', 0), input: '', key: { escape: true } },
    { name: 'alt+letter in NORMAL', state: normalAt('a', 0), input: 'x', key: { meta: true } },
    { name: 'ctrl+alt+letter', state: startVimLine('a'), input: 'x', key: { ctrl: true, meta: true } },
    { name: 'ctrl+letter', state: startVimLine('a'), input: 'u', key: { ctrl: true } },
    { name: 'tab', state: startVimLine('a'), input: '\t', key: { tab: true } },
    { name: 'up', state: startVimLine('a'), input: '', key: { upArrow: true } },
    { name: 'down', state: normalAt('a', 0), input: '', key: { downArrow: true } },
  ])('leaves $name to the caller', ({ state, input, key }) => {
    expect(editLine(state, input, inkKey(key))).toEqual({ kind: 'unhandled' });
  });

  it('drops a waiting operator on esc', () => {
    expect(edited(normalAt('a', 0, 'd'), '', { escape: true })).toEqual(normalAt('a', 0));
  });
});

describe('draftForMode', () => {
  const vimLine = normalAt('abc', 1);

  it('makes a plain draft a vim line and leaves a vim line as it is', () => {
    expect(draftForMode('vim', { text: 'abc' })).toEqual(startVimLine('abc'));
    expect(draftForMode('vim', vimLine)).toBe(vimLine);
  });

  it('makes a vim line plain in emacs mode', () => {
    expect(draftForMode('emacs', vimLine)).toEqual({ text: 'abc' });
    expect(draftForMode('emacs', { text: 'abc' })).toEqual({ text: 'abc' });
  });
});

describe('restartDraft', () => {
  it('opens a vim line again in INSERT and keeps a plain draft plain', () => {
    expect(restartDraft(normalAt('abc', 1), 'abc')).toEqual(startVimLine('abc'));
    expect(restartDraft({ text: 'abc' }, '')).toEqual(EMPTY_EDITOR);
  });
});

describe('modeIndicator', () => {
  it('names the mode at the right end of its columns', () => {
    expect(modeIndicator(startVimLine('a'), 14)).toEqual({ text: '  -- INSERT --', tone: 'green', bold: true });
    expect(modeIndicator(normalAt('a', 0), 16)).toEqual({ text: '    -- NORMAL --', tone: 'yellow', bold: true });
  });

  it('keeps its gap when the row has no room', () => {
    expect(modeIndicator(startVimLine('a'), 3)?.text).toBe('  -- INSERT --');
  });

  it('is absent for a plain draft', () => {
    expect(modeIndicator({ text: 'a' }, 20)).toBeUndefined();
  });
});

describe('inputWindow', () => {
  const ALPHABET = 'abcdefghij';

  it.each([
    { name: 'the start', state: normalAt(ALPHABET, 0), expected: ['', 'a', 'bcde'] },
    { name: 'the middle', state: normalAt(ALPHABET, 5), expected: ['de', 'f', 'gh'] },
    { name: 'the last character', state: normalAt(ALPHABET, 9), expected: ['ghi', 'j', ''] },
    { name: 'the end', state: startVimLine(ALPHABET), expected: ['ghij', ' ', ''] },
    { name: 'a plain end', state: { text: ALPHABET }, expected: ['ghij', ' ', ''] },
    { name: 'a short line', state: normalAt('abc', 1), expected: ['a', 'b', 'c'] },
    { name: 'an empty line', state: startVimLine(''), expected: ['', ' ', ''] },
  ])('shows $name', ({ state, expected }) => {
    const { before, cursor, after } = inputWindow(state, 5);

    expect([before, cursor, after]).toEqual(expected);
  });

  it('keeps the cursor cell when there is no room', () => {
    expect(inputWindow(startVimLine('abc'), 0)).toEqual({ before: '', cursor: ' ', after: '' });
  });

  it.each([1, 2, 3, 4, 5, 6, 7])('never overflows or halves an emoji at %i columns', width => {
    const text = '\u{1F600}'.repeat(9);
    const states = [{ text }, ...Array.from({ length: 9 }, (_, cursor) => normalAt(text, cursor))];

    for (const state of states) {
      const { before, cursor, after } = inputWindow(state, width);

      expect(before.length + cursor.length + after.length).toBeLessThanOrEqual(width);
      expect([before, cursor, after].filter(part => LONE_SURROGATE.test(part))).toEqual([]);
    }
  });
});
