import { describe, expect, it } from 'vitest';

import { PALETTE } from '../../views/palette.js';
import { themeFor } from './theme.js';

describe('themeFor', () => {
  it('maps truecolor to PALETTE', () => {
    const theme = themeFor('truecolor');

    expect(theme.text('code')).toEqual({ color: '#79c0ff' });
    expect(theme.text('dim')).toEqual({ color: '#6e7681' });
    expect(theme.text('ink', 'dim')).toEqual({ color: PALETTE.ink, backgroundColor: PALETTE.dim });
    expect(theme.border).toEqual({ color: '#3a414a' });
    expect(theme.focusBorder).toEqual({ color: '#22d3ee' });
    expect(theme.dividerActive).toEqual({ color: '#6e7681' });
  });

  it.each([
    { name: 'a named color', tone: 'magenta', expected: { color: 'magenta' } },
    { name: 'code', tone: 'code', expected: { color: 'blueBright' } },
    { name: 'a hunk header', tone: 'hunk', expected: { color: 'cyan' } },
    { name: 'normal text', tone: 'text', expected: {} },
    { name: 'bright text', tone: 'bright', expected: {} },
    { name: 'dim text', tone: 'dim', expected: { dimColor: true } },
  ] as const)('terminal: draws $name', ({ tone, expected }) => {
    expect(themeFor('terminal').text(tone)).toEqual(expected);
  });

  it.each([
    { name: 'a colored fill in black', background: 'red', expected: { color: 'black', backgroundColor: 'red' } },
    { name: 'a dim fill as inverted default colors', background: 'dim', expected: { inverse: true } },
    { name: 'a text fill as inverted default colors', background: 'text', expected: { inverse: true } },
  ] as const)('terminal: draws $name', ({ background, expected }) => {
    expect(themeFor('terminal').text('ink', background)).toEqual(expected);
  });

  it('terminal: keeps the color of an arrow on an inverted fill', () => {
    expect(themeFor('terminal').text('cyan', 'dim')).toEqual({ backgroundColor: 'cyan', inverse: true });
  });

  it('terminal: tells the resting, focused and grabbed borders apart', () => {
    const theme = themeFor('terminal');

    expect(theme.border).toEqual({ dimColor: true });
    expect(theme.focusBorder).toEqual({ color: 'cyan' });
    expect(theme.dividerActive).toEqual({});
  });
});
