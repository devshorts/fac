import { describe, expect, it } from 'vitest';

import { span } from './styled-text.js';
import { tabStripSpans } from './tab-strip-spans.js';

const CELLS = [
  { id: 'a', label: 'Alpha' },
  { id: 'b', label: 'Beta' },
];

describe('tabStripSpans', () => {
  it('pads each label, separates them with a dim space, and fills the active one when the bar has focus', () => {
    expect(tabStripSpans(CELLS, 'b', true)).toEqual([
      span(' Alpha ', 'dim'),
      span(' ', 'dim'),
      span(' Beta ', 'ink', { background: 'cyan', bold: true }),
    ]);
  });

  it('underlines the active label in cyan when the bar lacks focus', () => {
    expect(tabStripSpans(CELLS, 'a', false)[0]).toEqual(span(' Alpha ', 'cyan', { bold: true, underline: true }));
  });

  it('dims every label when none is active', () => {
    expect(tabStripSpans(CELLS, 'c', true).map((piece) => piece.tone)).toEqual(['dim', 'dim', 'dim']);
  });
});
