import { describe, expect, it } from 'vitest';

import { BORDER_COLOR, FOCUS_BORDER_COLOR, PALETTE, toneColor } from './theme.js';

describe('theme', () => {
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
      ink: '#0d1117',
    });
  });

  it('maps tones and borders to palette values', () => {
    expect(toneColor('code')).toBe('#79c0ff');
    expect(BORDER_COLOR).toBe('#3a414a');
    expect(FOCUS_BORDER_COLOR).toBe('#22d3ee');
  });
});
