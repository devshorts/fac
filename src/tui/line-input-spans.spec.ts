import { describe, expect, it } from 'vitest';

import { lineInputSpans } from './line-input-spans.js';
import { lineText } from './text/styled-text.js';

describe('lineInputSpans', () => {
  it.each([
    {
      name: 'a focused draft ends in a cursor',
      text: 'hello',
      placeholder: 'type',
      focused: true,
      width: 12,
      expected: '> hello ',
    },
    {
      name: 'an unfocused draft has no cursor',
      text: 'hello',
      placeholder: 'type',
      focused: false,
      width: 12,
      expected: '> hello',
    },
    {
      name: 'empty and focused shows the cursor then the placeholder',
      text: '',
      placeholder: 'type',
      focused: true,
      width: 12,
      expected: '>  type',
    },
    {
      name: 'empty and unfocused shows the placeholder',
      text: '',
      placeholder: 'type',
      focused: false,
      width: 12,
      expected: '> type',
    },
    {
      name: 'a long draft keeps its tail',
      text: 'abcdefghij',
      placeholder: '',
      focused: true,
      width: 8,
      expected: '> fghij ',
    },
    {
      name: 'a long placeholder is cut to the room',
      text: '',
      placeholder: 'abcdefghij',
      focused: false,
      width: 8,
      expected: '> abcde',
    },
  ])('$name', ({ text, placeholder, focused, width, expected }) => {
    expect(lineText({ spans: lineInputSpans({ text, placeholder, focused, width }) })).toBe(expected);
  });

  it('draws the cursor as a cyan cell', () => {
    const spans = lineInputSpans({ text: 'a', placeholder: '', focused: true, width: 10 });

    expect(spans.at(-1)).toEqual({ text: ' ', tone: 'ink', background: 'cyan' });
  });
});
