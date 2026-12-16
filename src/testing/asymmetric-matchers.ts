import { expect } from 'vitest';

/** Vitest types its asymmetric matchers as any; these return unknown, so an expected object stays type-safe. */
export function anyString(): unknown {
  return expect.any(String);
}

export function objectContaining(expected: Record<string, unknown>): unknown {
  return expect.objectContaining(expected);
}

export function stringContaining(expected: string): unknown {
  return expect.stringContaining(expected);
}

export function stringMatching(expected: RegExp): unknown {
  return expect.stringMatching(expected);
}
