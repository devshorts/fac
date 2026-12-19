import { describe, expect, it } from 'vitest';

import { mouseEventsIn, parseMouseInput, withoutMouseReports } from './mouse-events.js';

describe('parseMouseInput', () => {
  it.each([
    { name: 'left press', input: '\u001B[<0;5;3M', expected: [{ kind: 'press', button: 'left', x: 4, y: 2 }] },
    {
      name: 'release with ESC stripped',
      input: '[<0;5;3m',
      expected: [{ kind: 'release', button: 'left', x: 4, y: 2 }],
    },
    { name: 'middle press', input: '\u001B[<1;2;2M', expected: [{ kind: 'press', button: 'middle', x: 1, y: 1 }] },
    { name: 'right press', input: '\u001B[<2;9;9M', expected: [{ kind: 'press', button: 'right', x: 8, y: 8 }] },
    { name: 'wheel up', input: '\u001B[<64;1;1M', expected: [{ kind: 'wheel', button: 'up', x: 0, y: 0 }] },
    { name: 'wheel down', input: '\u001B[<65;10;4M', expected: [{ kind: 'wheel', button: 'down', x: 9, y: 3 }] },
    {
      name: 'modifier bit 4 is still left',
      input: '\u001B[<4;5;3M',
      expected: [{ kind: 'press', button: 'left', x: 4, y: 2 }],
    },
    {
      name: 'motion with the left button held is a drag',
      input: '\u001B[<32;10;5M',
      expected: [{ kind: 'drag', button: 'left', x: 9, y: 4 }],
    },
    {
      name: 'motion with the right button held is a drag',
      input: '\u001B[<34;10;5M',
      expected: [{ kind: 'drag', button: 'right', x: 9, y: 4 }],
    },
    { name: 'motion with no button is dropped', input: '\u001B[<35;5;3M', expected: [] },
    {
      name: 'two reports in one string',
      input: '\u001B[<0;5;3M\u001B[<0;5;3m',
      expected: [
        { kind: 'press', button: 'left', x: 4, y: 2 },
        { kind: 'release', button: 'left', x: 4, y: 2 },
      ],
    },
    { name: 'an incomplete report', input: '[<0;5', expected: undefined },
    { name: 'a letter', input: 'q', expected: undefined },
    { name: 'a report followed by a letter', input: '\u001B[<0;5;3Mq', expected: undefined },
    { name: 'empty input', input: '', expected: undefined },
  ])('$name', ({ input, expected }) => {
    expect(parseMouseInput(input)).toEqual(expected);
  });
});

describe('mouseEventsIn', () => {
  it('finds every report in a chunk that also holds key bytes', () => {
    expect(mouseEventsIn('a\u001B[<64;3;4Mj\u001B[<0;1;2M\u001B[A')).toEqual([
      { kind: 'wheel', button: 'up', x: 2, y: 3 },
      { kind: 'press', button: 'left', x: 0, y: 1 },
    ]);
  });

  it('finds nothing in plain keys', () => {
    expect(mouseEventsIn('hello\r')).toEqual([]);
  });
});

describe('withoutMouseReports', () => {
  it('removes every report and keeps the key bytes around them', () => {
    expect(withoutMouseReports('a\u001B[<0;3;4Mb\u001B[<64;1;1M')).toBe('ab');
  });

  it('keeps plain keys and escape sequences unchanged', () => {
    expect(withoutMouseReports('hi\r\u001B[A\u001B[200~x\u001B[201~')).toBe('hi\r\u001B[A\u001B[200~x\u001B[201~');
  });
});
