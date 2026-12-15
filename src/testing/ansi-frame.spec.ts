import { describe, expect, it } from 'vitest';

import { AnsiFrame } from './ansi-frame.js';

const ESC = '\u001B';
const PLAIN = { fg: undefined, bg: undefined, bold: false, underline: false, link: undefined };

describe('AnsiFrame', () => {
  it('strips SGR codes from rows and keeps cell positions', () => {
    const frame = AnsiFrame.parse(`${ESC}[1mab${ESC}[22mc\n${ESC}[38;2;34;211;238mxy${ESC}[39m`);

    expect(frame.rows).toEqual(['abc', 'xy']);
  });

  it.each([
    { name: 'bold until 22', raw: `${ESC}[1mab${ESC}[22mc`, row: 0, column: 2, expected: PLAIN },
    { name: 'bold', raw: `${ESC}[1mab${ESC}[22mc`, row: 0, column: 1, expected: { ...PLAIN, bold: true } },
    {
      name: 'truecolor foreground',
      raw: `${ESC}[38;2;34;211;238mx${ESC}[39m`,
      row: 0,
      column: 0,
      expected: { ...PLAIN, fg: '#22d3ee' },
    },
    {
      name: 'truecolor background with underline',
      raw: `${ESC}[48;2;13;17;23m${ESC}[4mx${ESC}[24m${ESC}[49my`,
      row: 0,
      column: 0,
      expected: { ...PLAIN, bg: '#0d1117', underline: true },
    },
    {
      name: 'closing codes clear the style',
      raw: `${ESC}[48;2;13;17;23m${ESC}[4mx${ESC}[24m${ESC}[49my`,
      row: 0,
      column: 1,
      expected: PLAIN,
    },
    { name: 'reset clears everything', raw: `${ESC}[1;38;2;1;2;3mx${ESC}[0my`, row: 0, column: 1, expected: PLAIN },
    {
      name: 'combined parameters',
      raw: `${ESC}[1;38;2;1;2;3mx`,
      row: 0,
      column: 0,
      expected: { ...PLAIN, bold: true, fg: '#010203' },
    },
    { name: 'a cell past the row is plain', raw: 'ab', row: 0, column: 9, expected: PLAIN },
  ])('$name', ({ raw, row, column, expected }) => {
    expect(AnsiFrame.parse(raw).styleAt(row, column)).toEqual(expected);
  });

  it.each([
    { name: 'BEL', terminator: '\u0007' },
    { name: 'ST', terminator: `${ESC}\\` },
  ])('reads OSC 8 links terminated by $name without taking cells', ({ terminator }) => {
    const raw = `see ${ESC}]8;;https://a.b/c${terminator}#6${ESC}]8;;${terminator} now`;

    const frame = AnsiFrame.parse(raw);

    expect(frame.rows).toEqual(['see #6 now']);
    expect(frame.styleOf('#6')?.link).toBe('https://a.b/c');
    expect(frame.styleOf('now')?.link).toBeUndefined();
  });

  it('finds the first row and style of a text', () => {
    const frame = AnsiFrame.parse(`top\n${ESC}[38;2;248;113;113mred${ESC}[39m row`);

    expect(frame.rowOf('row')).toBe(1);
    expect(frame.rowOf('missing')).toBe(-1);
    expect(frame.styleOf('red')?.fg).toBe('#f87171');
    expect(frame.styleOf('missing')).toBeUndefined();
  });
});
