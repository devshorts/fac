import { describe, expect, expectTypeOf, it } from 'vitest';

import { PALETTE, type PaletteColor, TERMINAL_PALETTE, type TerminalColor } from './palette.js';

describe('PALETTE', () => {
  it('holds the palette of the approved boards plus ink for text on fills', () => {
    expect(PALETTE).toEqual({
      cyan: '#22d3ee',
      yellow: '#facc15',
      green: '#4ade80',
      red: '#f87171',
      magenta: '#c084fc',
      code: '#79c0ff',
      dim: '#6e7681',
      text: '#c9d1d9',
      bright: '#f0f6fc',
      border: '#3a414a',
      greenDark: '#2ea05a',
      hunk: '#5fa8b8',
      ink: '#0d1117',
    });
  });
});

describe('TERMINAL_PALETTE', () => {
  it('gives every PALETTE name a terminal color', () => {
    expectTypeOf(TERMINAL_PALETTE).toEqualTypeOf<Readonly<Record<PaletteColor, TerminalColor>>>();
    expect(Object.keys(TERMINAL_PALETTE).sort()).toEqual(Object.keys(PALETTE).sort());
  });

  it('keeps normal and bright text in the default foreground and makes dim text and borders faint', () => {
    expect(TERMINAL_PALETTE).toMatchObject({ text: 'default', bright: 'default', dim: 'faint', border: 'faint' });
  });
});
