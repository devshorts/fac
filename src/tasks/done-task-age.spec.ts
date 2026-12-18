import { describe, expect, it } from 'vitest';

import { isDoneLongerThan } from './done-task-age.js';

/** isDoneLongerThan for a limit of 7 days, at noon on 8 March. */
function isOverLimit(task: Parameters<typeof isDoneLongerThan>[0]): boolean {
  return isDoneLongerThan(task, { days: 7, now: new Date('2026-03-08T12:00:00.000Z') });
}

describe('isDoneLongerThan', () => {
  it.each([
    ['exactly 7 days ago', '2026-03-01T12:00:00.000Z', false],
    ['1 ms more than 7 days ago', '2026-03-01T11:59:59.999Z', true],
    ['at a time it cannot read', 'yesterday', false],
  ])('judges a done task that last changed %s', (_when, updatedAt, expected) => {
    expect(isOverLimit({ status: 'done', updatedAt })).toBe(expected);
  });

  it('is false for an old task that is not done', () => {
    expect(isOverLimit({ status: 'cancelled', updatedAt: '2025-01-01T00:00:00.000Z' })).toBe(false);
  });
});
