import { describe, expect, it } from 'vitest';

import { UsageMeter } from './usage-meter.js';

describe('UsageMeter', () => {
  it('reports no tokens when only empty reports arrived', () => {
    const meter = new UsageMeter();

    meter.addTokens({});

    expect(meter.tokens()).toBeUndefined();
    expect(meter.sessionCostUsd()).toBeUndefined();
  });

  it('sums tokens field by field', () => {
    const meter = new UsageMeter();

    meter.addTokens({ inputTokens: 10, outputTokens: 3 });
    meter.addTokens({ inputTokens: 5, cacheReadTokens: 100 });

    expect(meter.tokens()).toEqual({ inputTokens: 15, outputTokens: 3, cacheReadTokens: 100 });
  });

  it('keeps the latest session cost and ignores an undefined report', () => {
    const meter = new UsageMeter();

    meter.reportSessionCost(1);
    meter.reportSessionCost(undefined);
    expect(meter.sessionCostUsd()).toBe(1);

    meter.reportSessionCost(2);
    expect(meter.sessionCostUsd()).toBe(2);
  });
});
