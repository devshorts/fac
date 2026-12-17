import { describe, expect, it } from 'vitest';

import { fittingEnd, fittingStart, graphemeEnd } from './grapheme-fit.js';

const HAN = '\u6f22';
const ACCENTED = 'e\u0301';

describe('graphemeEnd', () => {
  it.each([
    { name: 'an ASCII character', text: 'abc', start: 1, end: 2 },
    { name: 'a letter with a combining mark', text: `a${ACCENTED}b`, start: 1, end: 3 },
    { name: 'the end of the text', text: 'abc', start: 3, end: 3 },
  ])('finds the end of $name', ({ text, start, end }) => {
    expect(graphemeEnd(text, start)).toBe(end);
  });
});

describe('fittingEnd', () => {
  it.each([
    { name: 'ASCII', text: 'abcdef', start: 1, width: 3, end: 4 },
    { name: 'a text shorter than the width', text: 'abc', start: 1, width: 9, end: 3 },
    { name: 'wide characters', text: HAN.repeat(3), start: 1, width: 3, end: 2 },
    { name: 'a combining mark after the cut', text: `ab${ACCENTED}d`, start: 0, width: 3, end: 4 },
    { name: 'no width', text: 'abc', start: 1, width: 0, end: 1 },
  ])('cuts $name', ({ text, start, width, end }) => {
    expect(fittingEnd(text, start, width)).toBe(end);
  });
});

describe('fittingStart', () => {
  it.each([
    { name: 'ASCII', text: 'abcdef', width: 4, start: 2 },
    { name: 'a text shorter than the width', text: 'abc', width: 9, start: 0 },
    { name: 'wide characters', text: HAN.repeat(3), width: 3, start: 2 },
    { name: 'a combining mark', text: `a${ACCENTED}b`, width: 2, start: 1 },
    { name: 'no width', text: 'abc', width: 0, start: 3 },
  ])('keeps the end of $name', ({ text, width, start }) => {
    expect(fittingStart(text, width)).toBe(start);
  });
});
