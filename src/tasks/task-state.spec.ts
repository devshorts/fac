import { describe, expect, it } from 'vitest';

import { holdOf } from './task-state.js';

describe('holdOf', () => {
  it.each([
    { name: 'no reason', reason: undefined, expected: { source: 'cli' } },
    { name: 'a blank reason', reason: '   ', expected: { source: 'cli' } },
    { name: 'a padded reason', reason: '  waits for design ', expected: { source: 'cli', reason: 'waits for design' } },
  ])('$name', ({ reason, expected }) => {
    expect(holdOf('cli', reason)).toEqual(expected);
  });
});
