import { describe, expect, it } from 'vitest';

import { compactCount, shortDuration } from './durations.js';

describe('shortDuration', () => {
  it.each([
    [0, '0s'],
    [45_000, '45s'],
    [12 * 60_000 + 5_000, '12m'],
    [(2 * 60 + 14) * 60_000, '2h 14m'],
    [(27 * 60 + 5) * 60_000, '1d 3h'],
  ])('%i ms is %s', (ms, expected) => {
    expect(shortDuration(ms)).toBe(expected);
  });
});

describe('compactCount', () => {
  it('abbreviates thousands and millions', () => {
    expect(compactCount(182_345)).toBe('182k');
    expect(compactCount(950)).toBe('950');
    expect(compactCount(2_400_000)).toBe('2m');
  });
});
