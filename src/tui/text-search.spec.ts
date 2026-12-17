import { describe, expect, it } from 'vitest';

import { containsText, noMatchText } from './text-search.js';

describe('containsText', () => {
  it.each([
    { name: 'the middle of a value', text: 'bc', found: true },
    { name: 'another case', text: 'ABC', found: true },
    { name: 'spaces around the text', text: '  abc ', found: true },
    { name: 'a later value', text: 'x.y', found: true },
    { name: 'empty text', text: '', found: true },
    { name: 'spaces only', text: '  ', found: true },
    { name: 'a dot that a regex would match', text: 'a.c', found: false },
    { name: 'a regex that would match all', text: '.*', found: false },
  ])('is $found for $name', ({ text, found }) => {
    expect(containsText(['abcd', 'x.y'], text)).toBe(found);
  });
});

describe('noMatchText', () => {
  it('names the text, cut to the width', () => {
    expect(noMatchText('file', { text: 'zebra', width: 40 })).toBe('No file matches "zebra".');
    expect(noMatchText('task', { text: 'zebra', width: 12 })).toBe('No task m...');
  });
});
