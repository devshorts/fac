import { describe, expect, it } from 'vitest';

import { addRunUsage, hasRunUsage } from './run-usage.js';

describe('addRunUsage', () => {
  it('sums fields present on either side', () => {
    const sum = addRunUsage({ inputTokens: 10, costUsd: 0.5 }, { inputTokens: 5, outputTokens: 7 });

    expect(sum).toEqual({ inputTokens: 15, outputTokens: 7, costUsd: 0.5 });
  });

  it('keeps fields absent when neither side has them', () => {
    const sum = addRunUsage({ inputTokens: 1 }, {});

    expect(sum).toEqual({ inputTokens: 1 });
    expect(sum).not.toHaveProperty('costUsd');
    expect(sum).not.toHaveProperty('cacheReadTokens');
  });

  it('keeps a reported zero', () => {
    expect(addRunUsage({}, { costUsd: 0 })).toEqual({ costUsd: 0 });
  });
});

describe('hasRunUsage', () => {
  it('is false for an empty usage and true once any field is defined', () => {
    expect(hasRunUsage({})).toBe(false);
    expect(hasRunUsage({ cacheCreationTokens: 0 })).toBe(true);
  });
});
