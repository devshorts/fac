import { describe, expect, it } from 'vitest';

import { span, spansWidth } from './styled-text.js';

describe('spansWidth', () => {
  it('sums the text columns of the spans', () => {
    expect(spansWidth([span('ab', 'text'), span('cde', 'dim', { url: 'https://x.y' })])).toBe(5);
    expect(spansWidth([])).toBe(0);
  });

  it('counts a wide character as two columns, also when two spans share it', () => {
    expect(spansWidth([span('a\u6F22', 'text')])).toBe(3);
    expect(spansWidth([span('\u{1F468}\u200D', 'text'), span('\u{1F469}', 'dim')])).toBe(2);
  });
});
