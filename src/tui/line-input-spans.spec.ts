import { describe, expect, it } from 'vitest';

import { lineInputLines, type LineInputLinesRequest, lineInputRowCount } from './line-input-spans.js';
import { lineText, type StyledLine } from './text/styled-text.js';
import { startVimLine, type VimLine } from './vim-line.js';

const CURSOR = { text: ' ', tone: 'ink', background: 'cyan' };

type RowOptions = Partial<Pick<LineInputLinesRequest, 'focused' | 'placeholder' | 'rows' | 'width'>>;

function texts(request: RowOptions & { readonly text?: string }): string[] {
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
      const count = lineInputRowCount({ text }, 12);

      expect(texts({ text, focused: true, rows: 99 })).toHaveLength(count);
      expect(texts({ text, focused: false, rows: 99 })).toHaveLength(count);
    }
  );
});

describe('lineInputLines with a vim line', () => {
  function vimLines(draft: VimLine, request: RowOptions = {}): StyledLine[] {
    return lineInputLines({ placeholder: '', focused: true, width: 30, rows: 8, ...request, ...draft });
  }

  function normalAt(text: string, cursor: number): VimLine {
    return { mode: 'normal', text, cursor, undo: [], pending: undefined };
  }

  /** The text under the cursor cell, with the row it is on. */
  function cursorCells(lines: readonly StyledLine[]): { row: number; text: string }[] {
    return lines.flatMap(({ spans }, row) =>
      spans.filter(({ background }) => background === 'cyan').map(({ text }) => ({ row, text }))
    );
  }

  it('shows the mode at the right end of the row', () => {
    const lines = vimLines(startVimLine('hello'));

    expect(lines.map(lineText)).toEqual(['> hello           -- INSERT --']);
    expect(lines[0]?.spans.at(-1)).toMatchObject({ tone: 'green', bold: true });
  });

  it('draws the cursor on its character', () => {
    const lines = vimLines(normalAt('hello', 1));

    expect(lines.map(lineText)).toEqual(['> hello           -- NORMAL --']);
    expect(lines[0]?.spans[2]).toEqual({ text: 'e', tone: 'ink', background: 'cyan' });
  });

  it('keeps the placeholder of an empty line', () => {
    const lines = vimLines(startVimLine(''), { placeholder: 'type a message', width: 24 });

    expect(lines.map(lineText)).toEqual(['>  type a   -- INSERT --']);
  });

  it('wraps a long draft in the columns the mode leaves, with the mode on the first row', () => {
    const lines = vimLines(startVimLine('one two three four'), { width: 26 });

    expect(lines.map(lineText)).toEqual(['> one two     -- INSERT --', '  three', '  four ']);
  });

  it.each([
    { name: 'the first row', cursor: 0, expected: { row: 0, text: 'o' } },
    { name: 'the space a row breaks at', cursor: 7, expected: { row: 0, text: ' ' } },
    { name: 'the start of a wrapped row', cursor: 8, expected: { row: 1, text: 't' } },
    { name: 'a line break', cursor: 13, expected: { row: 1, text: ' ' } },
    { name: 'the line after a break', cursor: 14, expected: { row: 2, text: 'a' } },
    { name: 'a tab', cursor: 15, expected: { row: 2, text: ' ' } },
    { name: 'the character after a tab', cursor: 16, expected: { row: 2, text: '\u{1F600}' } },
  ])('draws one cursor on $name', ({ cursor, expected }) => {
    const lines = vimLines(normalAt('one two three\na\t\u{1F600}', cursor), { width: 26 });

    expect(cursorCells(lines)).toEqual([expected]);
  });

  it('keeps the cursor in the rows shown', () => {
    const rowsAt = (cursor: number) =>
      vimLines(normalAt('a\nb\nc\nd', cursor), { rows: 2 }).map(line => lineText(line).slice(0, 3));

    expect(rowsAt(0)).toEqual(['> a', '  b']);
    expect(rowsAt(2)).toEqual(['^ b', '  c']);
    expect(rowsAt(6)).toEqual(['^ c', '  d']);
  });

  it('shows no mode and no cursor without the focus', () => {
    expect(vimLines(normalAt('hello', 1), { focused: false }).map(lineText)).toEqual(['> hello']);
  });

  it('takes the counted rows with and without focus, inside its width', () => {
    const draft = normalAt(`${'abcd efgh '.repeat(5)}${'x'.repeat(45)}`, 12);
    const count = lineInputRowCount(draft, 30);
    const focused = vimLines(draft, { rows: 99 });

    expect(focused).toHaveLength(count);
    expect(vimLines(draft, { rows: 99, focused: false })).toHaveLength(count);
    expect(Math.max(...focused.map(line => lineText(line).length))).toBe(30);
  });
});
