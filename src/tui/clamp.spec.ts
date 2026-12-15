import { describe, expect, it } from 'vitest';

import { clamp, clampIndex } from './clamp.js';

describe('clamp', () => {
  it.each([
    { value: -1, expected: 0 },
    { value: 3, expected: 3 },
    { value: 9, expected: 5 },
  ])('$value into 0..5 is $expected', ({ value, expected }) => {
    expect(clamp(value, 0, 5)).toBe(expected);
  });
});

describe('clampIndex', () => {
  it.each([
    { value: -2, count: 4, expected: 0 },
    { value: 2, count: 4, expected: 2 },
    { value: 7, count: 4, expected: 3 },
    { value: 3, count: 0, expected: 0 },
  ])('$value of $count is $expected', ({ value, count, expected }) => {
    expect(clampIndex(value, count)).toBe(expected);
  });
});
