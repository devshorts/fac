import { describe, expect, it } from 'vitest';

import { displayWidth, padToWidth } from './display-width.js';

describe('displayWidth', () => {
  it.each([
    { name: 'ASCII', text: 'abc', width: 3 },
    { name: 'CJK characters', text: '\u6f22\u5b57', width: 4 },
    { name: 'a joined emoji', text: '\u{1F468}\u200d\u{1F469}\u200d\u{1F467}', width: 2 },
    { name: 'a combining mark', text: 'e\u0301', width: 1 },
    { name: 'a tab', text: 'a\tb', width: 10 },
    { name: 'a control character', text: 'a\u0007b', width: 2 },
    { name: 'no text', text: '', width: 0 },
  ])('counts the columns of $name', ({ text, width }) => {
    expect(displayWidth(text)).toBe(width);
  });
});

describe('padToWidth', () => {
  it.each([
    { text: 'ab', expected: 'ab  ' },
    { text: '\u6f22', expected: '\u6f22  ' },
    { text: '\u6f22\u5b57', expected: '\u6f22\u5b57' },
    { text: 'abcdef', expected: 'abcdef' },
  ])('pads $text to four columns', ({ text, expected }) => {
    expect(padToWidth(text, 4)).toBe(expected);
  });
});
