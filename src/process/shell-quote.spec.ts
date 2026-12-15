import { describe, expect, it } from 'vitest';

import { shellQuoteWords } from './shell-quote.js';

describe('shellQuoteWords', () => {
  it('single-quotes each word and joins them with a space', () => {
    expect(shellQuoteWords(['/usr/bin/node', '/opt/fac/dist/cli.js'])).toBe("'/usr/bin/node' '/opt/fac/dist/cli.js'");
  });

  it('escapes a single quote and keeps spaces inside one word', () => {
    expect(shellQuoteWords(["it's here"])).toBe("'it'\\''s here'");
  });
});
