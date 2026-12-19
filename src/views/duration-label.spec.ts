import { describe, expect, it } from 'vitest';

import { formatDuration, formatToolDuration } from './duration-label.js';

describe('formatDuration', () => {
  it.each([
    [0, '0s'],
    [499, '0s'],
    [500, '1s'],
    [42_000, '42s'],
    [59_500, '1m00s'],
    [252_000, '4m12s'],
    [245_000, '4m05s'],
    [3_599_500, '1h00m'],
    [3_661_000, '1h01m'],
    [3_900_000, '1h05m'],
    [-5, '0s'],
  ])('%d ms -> %s', (ms, expected) => {
    expect(formatDuration(ms)).toBe(expected);
  });
});

describe('formatToolDuration', () => {
  it.each([
    [0, '0ms'],
    [350, '350ms'],
    [999, '999ms'],
    [1000, '1.0s'],
    [2400, '2.4s'],
    [59_940, '59.9s'],
    [59_950, '1m00s'],
    [65_000, '1m05s'],
    [3_900_000, '1h05m'],
  ])('%d ms -> %s', (ms, expected) => {
    expect(formatToolDuration(ms)).toBe(expected);
  });
});
