import { describe, expect, it } from 'vitest';

import { osc8, safeLinkUrl, webLinkUrl } from './terminal-hyperlink.js';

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

describe('webLinkUrl', () => {
  it.each([
    { url: 'https://github.com/acme/app/pull/6', expected: 'https://github.com/acme/app/pull/6' },
    { url: 'http://localhost:3000/x', expected: 'http://localhost:3000/x' },
    { url: 'file:///tmp/run.command', expected: undefined },
    { url: 'https://a.b/\u001B]8;;x\u0007', expected: undefined },
  ])('$url', ({ url, expected }) => {
    expect(webLinkUrl(url)).toBe(expected);
  });
});

describe('osc8', () => {
  it('wraps the text in an OSC 8 open and close terminated by BEL', () => {
    expect(osc8('https://a.b/c', 'label')).toBe('\u001B]8;;https://a.b/c\u0007label\u001B]8;;\u0007');
  });
});
