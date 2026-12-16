import { describe, expect, it } from 'vitest';

import { scrolledBy, scrollWindow } from './scroll-window.js';

describe('scrollWindow', () => {
  it.each([
    {
      name: 'everything that fits exactly',
      request: { lineCount: 5, rows: 5, scroll: 0 },
      expected: { scroll: 0, viewport: 5, below: 0 },
    },
    {
      name: 'one line too many, which costs the sign row',
      request: { lineCount: 6, rows: 5, scroll: 0 },
      expected: { scroll: 0, viewport: 4, below: 2 },
    },
    {
      name: 'the middle',
      request: { lineCount: 20, rows: 5, scroll: 7 },
      expected: { scroll: 7, viewport: 4, below: 9 },
    },
    {
      name: 'the end',
      request: { lineCount: 20, rows: 5, scroll: 16 },
      expected: { scroll: 16, viewport: 4, below: 0 },
    },
    {
      name: 'past the end',
      request: { lineCount: 20, rows: 5, scroll: 99 },
      expected: { scroll: 16, viewport: 4, below: 0 },
    },
    {
      name: 'before the start',
      request: { lineCount: 20, rows: 5, scroll: -3 },
      expected: { scroll: 0, viewport: 4, below: 16 },
    },
    {
      name: 'a scroll kept after the text came to fit',
      request: { lineCount: 3, rows: 5, scroll: 2 },
      expected: { scroll: 0, viewport: 5, below: 0 },
    },
    {
      name: 'no lines',
      request: { lineCount: 0, rows: 5, scroll: 0 },
      expected: { scroll: 0, viewport: 5, below: 0 },
    },
    {
      name: 'no rows',
      request: { lineCount: 4, rows: 0, scroll: 0 },
      expected: { scroll: 0, viewport: 0, below: 4 },
    },
  ])('windows $name', ({ request, expected }) => {
    expect(scrollWindow(request)).toEqual({ lineCount: request.lineCount, rows: request.rows, ...expected });
  });
});

describe('scrolledBy', () => {
  it.each([
    { name: 'down', scroll: 7, delta: 3, expected: 10 },
    { name: 'up', scroll: 7, delta: -1, expected: 6 },
    { name: 'to the top and no further', scroll: 2, delta: -3, expected: 0 },
    { name: 'to the end and no further', scroll: 15, delta: 3, expected: 16 },
  ])('moves $name', ({ scroll, delta, expected }) => {
    expect(scrolledBy(scrollWindow({ lineCount: 20, rows: 5, scroll }), delta)).toBe(expected);
  });

  it('stays at the top when everything fits', () => {
    expect(scrolledBy(scrollWindow({ lineCount: 5, rows: 5, scroll: 0 }), 1)).toBe(0);
  });
});
