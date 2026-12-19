import { describe, expect, it } from 'vitest';

import { parseJsonObject } from './json-line.js';
import { logLineTimestampMs, stampLogLine } from './log-stamp.js';

describe('stampLogLine', () => {
  it('stamps a JSON object line with fac_ts first and leaves the rest byte-identical', () => {
    const raw = '{"type":"assistant", "message":{"a":1}}';

    expect(stampLogLine(raw, 1500)).toBe('{"fac_ts":1500,"type":"assistant", "message":{"a":1}}');
  });

  it('leaves a non-JSON line unchanged', () => {
    expect(stampLogLine('plain output', 1500)).toBe('plain output');
    expect(stampLogLine('{not json', 1500)).toBe('{not json');
    expect(stampLogLine('[1,2]', 1500)).toBe('[1,2]');
  });

  it('stamps {}', () => {
    expect(stampLogLine('{}', 7)).toBe('{"fac_ts":7}');
    expect(stampLogLine('{ }', 7)).toBe('{"fac_ts":7}');
  });

  it('leaves a line that already has fac_ts unchanged', () => {
    const raw = '{"fac_ts":1,"type":"user"}';

    expect(stampLogLine(raw, 1500)).toBe(raw);
  });

  it('writes the trimmed raw', () => {
    expect(stampLogLine('  {"type":"user"}  ', 9)).toBe('{"fac_ts":9,"type":"user"}');
  });
});

describe('logLineTimestampMs', () => {
  it('reads the stamp back and returns undefined for an unstamped line', () => {
    const stamped = parseJsonObject(stampLogLine('{"type":"user"}', 1234)) ?? {};

    expect(logLineTimestampMs(stamped)).toBe(1234);
    expect(logLineTimestampMs({ type: 'user' })).toBeUndefined();
    expect(logLineTimestampMs({ fac_ts: 'soon' })).toBeUndefined();
  });
});
