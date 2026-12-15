import { describe, expect, it } from 'vitest';

import { terminalText } from './terminal-text.js';

describe('terminalText', () => {
  it.each([
    { name: 'plain text', text: 'const a = 1;', expected: 'const a = 1;' },
    { name: 'a leading tab', text: '\tif x', expected: '    if x' },
    { name: 'a tab after text, to the next stop', text: 'ab\tc', expected: 'ab  c' },
    { name: 'a carriage return', text: 'dos line\r', expected: 'dos line' },
    { name: 'colour and cursor sequences', text: '\u001B[31mred\u001B[0m\u001B[2J!', expected: 'red!' },
    { name: 'a hyperlink sequence', text: '\u001B]8;;https://x.y\u0007link\u001B]8;;\u0007', expected: 'link' },
    { name: 'other control characters', text: 'a\u0007b\u0000c\u007F', expected: 'abc' },
  ])('renders $name as it can be drawn on one row', ({ text, expected }) => {
    expect(terminalText(text)).toBe(expected);
  });
});
