import { describe, expect, it } from 'vitest';

import { BORDER_COLOR, FOCUS_BORDER_COLOR, toneColor } from './theme.js';

describe('theme', () => {
  it('maps tones and borders to palette values', () => {
    expect(toneColor('code')).toBe('#79c0ff');
    expect(BORDER_COLOR).toBe('#3a414a');
    expect(FOCUS_BORDER_COLOR).toBe('#22d3ee');
  });
});
