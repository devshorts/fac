import type { JsonObject } from '../json/json-object.js';

import { numberField, parseJsonObject } from './json-line.js';

export const LOG_STAMP_KEY = 'fac_ts';

/**
 * `{"fac_ts":<atMs>,...rest}` when the trimmed raw is a JSON object (`{"fac_ts":<atMs>}` for `{}`); raw unchanged
 * otherwise, and when it already has a `fac_ts` key. The rest of the line keeps its original bytes.
 */
export function stampLogLine(raw: string, atMs: number): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{')) {
    return raw;
  }
  const record = parseJsonObject(trimmed);
  if (record === undefined || LOG_STAMP_KEY in record) {
    return raw;
  }
  const stamp = JSON.stringify({ [LOG_STAMP_KEY]: atMs });

  return Object.keys(record).length === 0 ? stamp : `${stamp.slice(0, -1)},${trimmed.slice(1)}`;
}

/** Unix ms that RunLog stamped on the record; undefined for lines from before stamping or not written by RunLog. */
export function logLineTimestampMs(record: JsonObject): number | undefined {
  return numberField(record, LOG_STAMP_KEY);
}
