import { describe, expect, it } from 'vitest';

import { formatDuration } from './duration-label.js';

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
