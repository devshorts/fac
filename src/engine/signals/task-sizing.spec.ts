import { describe, expect, it } from 'vitest';

import { withSizeSignal } from './task-sizing.js';

describe('withSizeSignal', () => {
  it.each([
    {
      name: 'unsized takes the signal',
      current: undefined,
      signal: 'large',
      expected: { value: 'large', source: 'signal' },
    },
    {
      name: 'a signal replaces a signal',
      current: { value: 'large', source: 'signal' },
      signal: 'small',
      expected: { value: 'small', source: 'signal' },
    },
    {
      name: 'a given size never changes',
      current: { value: 'small', source: 'given' },
      signal: 'large',
      expected: { value: 'small', source: 'given' },
    },
  ] as const)('$name', ({ current, signal, expected }) => {
    expect(withSizeSignal(current, signal)).toEqual(expected);
  });
});
