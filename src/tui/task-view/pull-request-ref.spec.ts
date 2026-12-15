import { describe, expect, it } from 'vitest';

import { findPullRequest } from './pull-request-ref.js';

const PR6 = 'https://github.com/acme/app/pull/6';
const PR7 = 'https://github.com/acme/app/pull/7';

describe('findPullRequest', () => {
  it.each([
    { name: 'no URL', texts: ['nothing here', 'Merged pull request #6'], expected: undefined },
    { name: 'a URL with no state phrase', texts: [`see ${PR6}`], expected: { number: 6, url: PR6, state: undefined } },
    { name: 'the last URL wins', texts: [PR6, `opened ${PR7}`], expected: { number: 7, url: PR7, state: undefined } },
    {
      name: 'creating pull request means open',
      texts: ['Creating pull request for factory/T-001 into main', PR6],
      expected: { number: 6, url: PR6, state: 'open' },
    },
    {
      name: 'already exists means open',
      texts: [`a pull request already exists: ${PR6}`],
      expected: { number: 6, url: PR6, state: 'open' },
    },
    { name: 'merged', texts: [PR6, 'Merged pull request #6'], expected: { number: 6, url: PR6, state: 'merged' } },
    { name: 'closed', texts: [PR6, 'Closed pull request #6'], expected: { number: 6, url: PR6, state: 'closed' } },
    {
      name: 'the last state phrase wins',
      texts: ['Creating pull request', PR6, 'Merged pull request #6'],
      expected: { number: 6, url: PR6, state: 'merged' },
    },
    {
      name: 'quotes and brackets end the URL',
      texts: [JSON.stringify({ text: PR6 }), `[PR](${PR6})`],
      expected: { number: 6, url: PR6, state: undefined },
    },
  ])('$name', ({ texts, expected }) => {
    expect(findPullRequest(texts)).toEqual(expected);
  });
});
