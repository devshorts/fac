import { describe, expect, it } from 'vitest';

import { isJsonObject } from './json-object.js';

describe('isJsonObject', () => {
  it.each([
    { name: 'an empty object', value: {}, expected: true },
    { name: 'an object with a key', value: { a: 1 }, expected: true },
    { name: 'an array', value: [], expected: false },
    { name: 'null', value: null, expected: false },
    { name: 'a string', value: 'x', expected: false },
    { name: 'undefined', value: undefined, expected: false },
  ])('is $expected for $name', ({ value, expected }) => {
    expect(isJsonObject(value)).toBe(expected);
  });
});
