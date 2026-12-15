import { type RunUsage, RunUsageSchema } from './task-state.js';

const USAGE_KEYS = RunUsageSchema.keyof().options;

/** Field-wise sum; a field is present in the result iff it is present in a or b. Accepts RunTokens too. */
export function addRunUsage<T extends RunUsage>(a: T, b: T): T {
  const sum: RunUsage = {};

  for (const key of USAGE_KEYS) {
    const left = a[key];
    const right = b[key];
    if (left !== undefined || right !== undefined) {
      sum[key] = (left ?? 0) + (right ?? 0);
    }
  }

  return sum as T;
}

/** True when at least one field of usage is defined. */
export function hasRunUsage(usage: RunUsage): boolean {
  return USAGE_KEYS.some(key => usage[key] !== undefined);
}
