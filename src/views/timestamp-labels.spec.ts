import { describe, expect, it } from 'vitest';

import { dayBreaks, formatClock, formatClockSeconds, formatDay, parseTimestamp } from './timestamp-labels.js';

const AT = '2026-12-17T21:09:05.123Z';

describe('timestamp labels', () => {
  it('formats the UTC day, clock and clock with seconds', () => {
    expect(formatDay(AT)).toBe('2026-12-17');
    expect(formatClock(AT)).toBe('21:09');
    expect(formatClockSeconds(AT)).toBe('21:09:05');
  });
});

describe('parseTimestamp', () => {
  it('keeps a valid UTC timestamp', () => {
    expect(parseTimestamp(AT)).toBe(AT);
  });

  it('normalizes an offset to UTC', () => {
    expect(parseTimestamp('2026-12-18T01:00:00+02:00')).toBe('2026-12-17T23:00:00.000Z');
  });

  it.each(['nope', '', '2026-13-45T99:00:00Z'])('rejects %j', raw => {
    expect(parseTimestamp(raw)).toBeUndefined();
  });
});

describe('dayBreaks', () => {
  it('marks the first dated item and each later change of day', () => {
    const items = [undefined, '2026-12-17T21:09:00Z', '2026-12-17T22:00:00Z', undefined, '2026-12-18T01:00:00Z'];

    const breaks = dayBreaks(items, item => item);

    expect(breaks).toEqual([undefined, '2026-12-17', undefined, undefined, '2026-12-18']);
  });

  it('gives no breaks when no item has a time', () => {
    expect(dayBreaks([1, 2], () => undefined)).toEqual([undefined, undefined]);
  });
});
