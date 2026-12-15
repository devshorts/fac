import { describe, expect, it } from 'vitest';

import { span, spansWidth } from './styled-text.js';

describe('spansWidth', () => {
  it('sums the text columns of the spans', () => {
    expect(spansWidth([span('ab', 'text'), span('cde', 'dim', { url: 'https://x.y' })])).toBe(5);
    expect(spansWidth([])).toBe(0);
  });
});
