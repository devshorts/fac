import { describe, expect, it, vi } from 'vitest';

import { KeyedMemo } from './keyed-memo.js';

describe('KeyedMemo', () => {
  it('loads once while the key stays the same, even when the value is undefined', () => {
    const load = vi.fn<() => string | undefined>(() => undefined);
    const memo = new KeyedMemo<string | undefined>();

    memo.read('a', load);
    memo.read('a', load);

    expect(load).toHaveBeenCalledOnce();
  });

  it('loads again when the key changes, and keeps only the last value', () => {
    const memo = new KeyedMemo<string>();

    expect(memo.read('a', () => 'first')).toBe('first');
    expect(memo.read('b', () => 'second')).toBe('second');
    expect(memo.read('b', () => 'unused')).toBe('second');
    expect(memo.read('a', () => 'third')).toBe('third');
  });

  it('loads again after forget', () => {
    const memo = new KeyedMemo<string>();

    memo.read('a', () => 'first');
    memo.forget();

    expect(memo.read('a', () => 'second')).toBe('second');
  });

  it('keeps nothing when the load throws', () => {
    const memo = new KeyedMemo<string>();

    const failing = () => {
      throw new Error('broken');
    };

    expect(() => memo.read('a', failing)).toThrow('broken');
    expect(memo.read('a', () => 'value')).toBe('value');
  });
});
