import { describe, expect, it } from 'vitest';

import { PULL_URL, scanUrls } from './url-scan.js';

describe('scanUrls', () => {
  it.each([
    { text: 'see https://x.y/z now', expected: [{ url: 'https://x.y/z', index: 4 }] },
    { text: 'at https://x.y/z.', expected: [{ url: 'https://x.y/z', index: 3 }] },
    {
      text: '(http://a.b/c) and "https://d.e/f"',
      expected: [
        { url: 'http://a.b/c', index: 1 },
        { url: 'https://d.e/f', index: 20 },
      ],
    },
    { text: 'no links here', expected: [] },
  ])('$text', ({ text, expected }) => {
    expect(scanUrls(text)).toEqual(expected);
  });
});

describe('PULL_URL', () => {
  it('matches a GitHub pull URL and captures its number, stopping at quotes and brackets', () => {
    const matches = [...'["https://github.com/acme/app/pull/12"] (https://github.com/a/b/pull/3)'.matchAll(PULL_URL)];

    expect(matches.map((match) => [match[0], match[1]])).toEqual([
      ['https://github.com/acme/app/pull/12', '12'],
      ['https://github.com/a/b/pull/3', '3'],
    ]);
  });
});
