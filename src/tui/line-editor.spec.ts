import { describe, expect, it } from 'vitest';

import { inkKey } from '../testing/ink-key.js';
import { editLine, EMPTY_EDITOR, visibleInputText } from './line-editor.js';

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

describe('visibleInputText', () => {
  it.each([
    { text: 'short', width: 10, expected: 'short' },
    { text: 'abcdefghij', width: 10, expected: 'bcdefghij' },
    { text: 'x'.repeat(150), width: 40, expected: 'x'.repeat(39) },
    { text: 'abc', width: 1, expected: '' },
    { text: 'abc', width: 0, expected: '' },
  ])('$text at $width columns shows $expected', ({ text, width, expected }) => {
    expect(visibleInputText(text, width)).toBe(expected);
  });
});
