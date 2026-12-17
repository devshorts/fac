import { describe, expect, it } from 'vitest';

import { lineInputLines, type LineInputLinesRequest, lineInputRowCount } from './line-input-spans.js';
import { lineText } from './text/styled-text.js';

const CURSOR = { text: ' ', tone: 'ink', background: 'cyan' };

function texts(request: Partial<LineInputLinesRequest>): string[] {
  return lineInputLines({ text: '', placeholder: '', focused: false, width: 12, rows: 8, ...request }).map(lineText);
}

describe('lineInputLines', () => {
  it.each([
    { name: 'a focused draft ends in a cursor', text: 'hello', focused: true, expected: ['> hello '] },
    { name: 'an unfocused draft has no cursor', text: 'hello', focused: false, expected: ['> hello'] },
    { name: 'empty and focused shows the cursor then the placeholder', text: '', focused: true, expected: ['>  type'] },
    { name: 'empty and unfocused shows the placeholder', text: '', focused: false, expected: ['> type'] },
  ])('$name', ({ text, focused, expected }) => {
    expect(texts({ text, placeholder: 'type', focused })).toEqual(expected);
  });

  it('cuts a long placeholder to one row', () => {
    expect(texts({ placeholder: 'abcdef ghij', width: 8 })).toEqual(['> abcde']);
  });

  it.each([
    { name: 'a row that is exactly full', text: 'abcd efgh', expected: ['> abcd efgh'] },
    { name: 'the last space that fits', text: 'one two three', expected: ['> one two', '  three'] },
    { name: 'a word longer than a row', text: 'abcdefghijklm', expected: ['> abcdefghi', '  jklm'] },
    { name: 'a space typed at the end of a full row', text: 'abcd efgh ', expected: ['> abcd efgh', '  '] },
    { name: 'every kind of line break', text: 'a\r\nb\rc\n\nd', expected: ['> a', '  b', '  c', '  ', '  d'] },
    { name: 'a tab, drawn as spaces', text: '\tab', expected: ['>     ab'] },
    { name: 'control characters, which it drops', text: 'a\u0007b', expected: ['> ab'] },
  ])('wraps $name', ({ text, expected }) => {
    expect(texts({ text })).toEqual(expected);
  });

  it('shows the last rows under a ^ when more rows than fit', () => {
    const text = 'a\nb\nc\nd';

    expect(texts({ text, rows: 2 })).toEqual(['^ c', '  d']);
    expect(texts({ text, rows: 4 })).toEqual(['> a', '  b', '  c', '  d']);
  });

  it('draws the mark in cyan whether or not rows are hidden', () => {
    const marks = [1, 2].map(
      rows => lineInputLines({ text: 'a\nb', placeholder: '', focused: false, width: 12, rows })[0]?.spans[0]
    );

    expect(marks).toEqual([
      { text: '^ ', tone: 'cyan' },
      { text: '> ', tone: 'cyan' },
    ]);
  });

  it('draws the cursor as a cyan cell after the last character only', () => {
    const lines = lineInputLines({ text: 'one two three', placeholder: '', focused: true, width: 12, rows: 8 });

    expect(lines.map(line => line.spans.at(-1))).toEqual([{ text: 'one two', tone: 'text' }, CURSOR]);
  });

  it('fills its width, cursor included, and no more', () => {
    const text = `${'abcd efgh '.repeat(5)}${'x'.repeat(45)}`;

    expect(Math.max(...texts({ text, focused: true, rows: 20 }).map(row => row.length))).toBe(12);
  });

  it.each(['', 'hello', 'abcd efgh', 'abcd efgh ', 'one two three', 'a\n\nb'])(
    'takes the counted rows with and without focus for %j',
    text => {
      const count = lineInputRowCount(text, 12);

      expect(texts({ text, focused: true, rows: 99 })).toHaveLength(count);
      expect(texts({ text, focused: false, rows: 99 })).toHaveLength(count);
    }
  );
});
