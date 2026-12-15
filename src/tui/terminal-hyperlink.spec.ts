import { describe, expect, it } from 'vitest';

import { linkifySpans, osc8, safeLinkUrl } from './terminal-hyperlink.js';

describe('safeLinkUrl', () => {
  it.each([
    { url: 'https://github.com/acme/app/pull/6', expected: 'https://github.com/acme/app/pull/6' },
    { url: 'http://localhost:3000/x?a=1', expected: 'http://localhost:3000/x?a=1' },
    { url: 'file:///tmp/task/design.md', expected: 'file:///tmp/task/design.md' },
    { url: 'javascript:alert(1)', expected: undefined },
    { url: 'https://a.b/with space', expected: undefined },
    { url: 'https://a.b/\u001B]8;;x\u0007', expected: undefined },
    { url: 'https://a.b/café', expected: undefined },
    { url: 'ftp://a.b/x', expected: undefined },
  ])('$url', ({ url, expected }) => {
    expect(safeLinkUrl(url)).toBe(expected);
  });
});

describe('osc8', () => {
  it('wraps the text in an OSC 8 open and close terminated by BEL', () => {
    expect(osc8('https://a.b/c', 'label')).toBe('\u001B]8;;https://a.b/c\u0007label\u001B]8;;\u0007');
  });
});

describe('linkifySpans', () => {
  it('gives each bare URL its own underlined code span with the url', () => {
    expect(linkifySpans('see https://x.y/z now', 'text')).toEqual([
      { text: 'see ', tone: 'text' },
      { text: 'https://x.y/z', tone: 'code', underline: true, url: 'https://x.y/z' },
      { text: ' now', tone: 'text' },
    ]);
  });

  it('leaves trailing punctuation out of the link', () => {
    expect(linkifySpans('at https://x.y/z.', 'dim')).toEqual([
      { text: 'at ', tone: 'dim' },
      { text: 'https://x.y/z', tone: 'code', underline: true, url: 'https://x.y/z' },
      { text: '.', tone: 'dim' },
    ]);
  });

  it('returns one span for text without URLs and none for empty text', () => {
    expect(linkifySpans('no links here', 'text')).toEqual([{ text: 'no links here', tone: 'text' }]);
    expect(linkifySpans('', 'text')).toEqual([]);
  });
});
