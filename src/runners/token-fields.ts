import type { JsonObject } from '../json/json-object.js';
import type { RunTokens } from '../tasks/task-state.js';

import { countField } from './json-line.js';

/** Maps a RunTokens key to the field name one CLI uses for it in its usage object. */
export type TokenFieldMap = ReadonlyArray<readonly [keyof RunTokens, string]>;

/** Reads the mapped counts from a CLI usage object; a key is set only when its field holds a valid count. */
export function readTokenCounts(usage: JsonObject, fields: TokenFieldMap): RunTokens {
  const tokens: RunTokens = {};

  for (const [key, field] of fields) {
    const count = countField(usage, field);
    if (count !== undefined) {
      tokens[key] = count;
    }
  }

  return tokens;
}
