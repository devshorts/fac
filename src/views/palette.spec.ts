import { describe, expect, it } from 'vitest';

import { PALETTE } from './palette.js';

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
