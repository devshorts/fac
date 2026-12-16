import { describe, expect, it } from 'vitest';

import { lineText, span, type Span } from './styled-text.js';
import {
  clipSpans,
  cutLines,
  ELLIPSIS,
  indented,
  labelledRow,
  truncateSpans,
  truncateStart,
  truncateText,
  wrapLines,
  wrapSpans,
} from './word-wrap.js';

describe('wrapLines', () => {
  it('breaks at spaces, hard-breaks long words and keeps short lines', () => {
    expect(wrapLines(['short', 'aaa bbb ccc', 'xxxxxxxxxx', ''], 7)).toEqual([
      'short',
      'aaa bbb',
      'ccc',
      'xxxxxxx',
      'xxx',
      '',
    ]);
  });
});

describe('wrapSpans', () => {
  it.each([
    { name: 'short text stays one line', text: 'one two', width: 10, indent: 0, expected: ['one two'] },
    {
      name: 'breaks at the last space that fits',
      text: 'one two three',
      width: 7,
      indent: 0,
      expected: ['one two', 'three'],
    },
    {
      name: 'indents continuation lines',
      text: '- item one two three',
      width: 10,
      indent: 2,
      expected: ['- item one', '  two', '  three'],
    },
    {
      name: 'hard-breaks a word longer than the width',
      text: 'x'.repeat(30),
      width: 10,
      indent: 0,
      expected: ['x'.repeat(10), 'x'.repeat(10), 'x'.repeat(10)],
    },
    { name: 'drops the indent when it leaves no room', text: 'aaa bbb', width: 3, indent: 4, expected: ['aaa', 'bbb'] },
    { name: 'an empty line stays one empty line', text: '', width: 10, indent: 0, expected: [''] },
  ])('$name', ({ text, width, indent, expected }) => {
    const lines = wrapSpans([span(text, 'text')], { width, indent });

    expect(lines.map(lineText)).toEqual(expected);
  });

  it('never exceeds the width and never adds an ellipsis', () => {
    const words = Array.from({ length: 30 }, (_, index) => `word${index}`).join(' ');

    const lines = wrapSpans([span(words, 'text')], { width: 20, indent: 3 }).map(lineText);

    expect(lines.every(line => line.length <= 20)).toBe(true);
    expect(lines.some(line => line.includes('...'))).toBe(false);
    expect(lines.map(line => line.trim()).join(' ')).toBe(words);
  });

  it('keeps the style of each piece, and the url of a split link on both rows', () => {
    const url = 'https://example.com/a/very/long/path';
    const spans: Span[] = [span('see ', 'text'), span(url, 'code', { underline: true, url })];

    const lines = wrapSpans(spans, { width: 20, indent: 0 });

    expect(lines.map(lineText)).toEqual(['see', 'https://example.com/', 'a/very/long/path']);
    expect(lines[1]?.spans).toEqual([{ text: 'https://example.com/', tone: 'code', underline: true, url }]);
    expect(lines[2]?.spans[0]?.url).toBe(url);
  });

  it('gives continuation indents the text tone', () => {
    const lines = wrapSpans([span('aaa bbb', 'code', { bold: true })], { width: 5, indent: 2 });

    expect(lines[1]?.spans).toEqual([
      { text: '  ', tone: 'text' },
      { text: 'bbb', tone: 'code', bold: true },
    ]);
  });
});

describe('clipSpans', () => {
  it('cuts spans to the width with no marker and keeps styles', () => {
    const spans = [span('abc', 'cyan', { bold: true }), span('defgh', 'dim')];

    expect(clipSpans(spans, 5)).toEqual([
      { text: 'abc', tone: 'cyan', bold: true },
      { text: 'de', tone: 'dim' },
    ]);

    expect(clipSpans(spans, 20)).toEqual(spans);
    expect(clipSpans(spans, 0)).toEqual([]);
  });
});

describe('truncateText', () => {
  it.each([
    { text: 'abcdefgh', width: 8, expected: 'abcdefgh' },
    { text: 'abcdefgh', width: 7, expected: `abcd${ELLIPSIS}` },
    { text: 'abcdefgh', width: 2, expected: ELLIPSIS.slice(0, 2) },
    { text: 'abcdefgh', width: 0, expected: '' },
  ])('cuts $text to $width', ({ text, width, expected }) => {
    expect(truncateText(text, width)).toBe(expected);
  });
});

describe('truncateStart', () => {
  it('replaces the start of a text that does not fit with two dots', () => {
    expect(truncateStart('src/views/changed-files.ts', 21)).toBe('..ws/changed-files.ts');
    expect(truncateStart('a.ts', 4)).toBe('a.ts');
    expect(truncateStart('a.ts', 2)).toBe('..');
    expect(truncateStart('a.ts', 0)).toBe('');
  });
});

describe('truncateSpans', () => {
  it('ends spans cut to the width with an ellipsis in the last kept piece style', () => {
    const spans = [span('abc', 'cyan', { bold: true }), span('defgh', 'dim')];

    expect(truncateSpans(spans, 7)).toEqual([
      { text: 'abc', tone: 'cyan', bold: true },
      { text: `d${ELLIPSIS}`, tone: 'dim' },
    ]);

    expect(truncateSpans(spans, 6)).toEqual([{ text: `abc${ELLIPSIS}`, tone: 'cyan', bold: true }]);
    expect(truncateSpans(spans, 8)).toEqual(spans);
    expect(truncateSpans(spans, 2)).toEqual([{ text: ELLIPSIS.slice(0, 2), tone: 'cyan', bold: true }]);
    expect(truncateSpans(spans, 0)).toEqual([]);
  });
});

describe('cutLines', () => {
  const lines = ['one two', 'three four', 'five'].map(text => ({ spans: [span(text, 'text')] }));

  it.each([
    { rows: 3, width: 10, expected: ['one two', 'three four', 'five'] },
    { rows: 2, width: 10, expected: ['one two', 'three f...'] },
    { rows: 1, width: 10, expected: ['one two...'] },
    { rows: 0, width: 10, expected: [] },
    { rows: -2, width: 10, expected: [] },
  ])('keeps $rows rows of $width columns', ({ rows, width, expected }) => {
    expect(cutLines(lines, { rows, width }).map(lineText)).toEqual(expected);
  });
});

describe('labelledRow', () => {
  it('pads the dim label to the label width and indents wrapped value rows under the value', () => {
    const rows = labelledRow('branch', [span('one two three', 'text')], { labelWidth: 8, width: 16 });

    expect(rows.map(lineText)).toEqual(['branch  one two', '        three']);
    expect(rows[0]?.spans[0]).toEqual({ text: 'branch  ', tone: 'dim' });
  });

  it('starts a value longer than the row on the label row and hard-breaks it under the value', () => {
    const rows = labelledRow('branch', [span('x'.repeat(20), 'text')], { labelWidth: 8, width: 16 });

    expect(rows.map(lineText)).toEqual([
      `branch  ${'x'.repeat(8)}`,
      `        ${'x'.repeat(8)}`,
      `        ${'x'.repeat(4)}`,
    ]);
  });

  it('draws the label in the tone it is given', () => {
    const rows = labelledRow(' > ', [span('one', 'text')], { labelWidth: 3, width: 16, labelTone: 'cyan' });

    expect(rows[0]?.spans[0]).toEqual({ text: ' > ', tone: 'cyan' });
  });
});

describe('indented', () => {
  it('indents every row, the first included', () => {
    const rows = indented([span('one two three', 'text')], { indent: 4, width: 11 });

    expect(rows.map(lineText)).toEqual(['    one two', '    three']);
  });
});
