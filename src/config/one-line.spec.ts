import { describe, expect, it } from 'vitest';

import { onOneLine } from './one-line.js';

describe('onOneLine', () => {
  it.each([
    ['\\n', 'one\ntwo'],
    ['\\r\\n', 'one\r\ntwo'],
    ['a lone \\r', 'one\rtwo'],
    ['a blank line and indentation', 'one  \n\n  two'],
  ])('replaces %s with one space', (_name, text) => {
    expect(onOneLine(text)).toBe('one two');
  });

  it('keeps spaces within a line', () => {
    expect(onOneLine('one  two')).toBe('one  two');
  });
});
