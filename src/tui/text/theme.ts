import { createContext, useContext } from 'react';

import type { TuiPalette } from '../../config/schema.js';

import { PALETTE, type PaletteColor, TERMINAL_PALETTE, type TerminalColor } from '../../views/palette.js';

/** Every palette entry that may colour text or a span background. */
export type Tone = Exclude<PaletteColor, 'border'>;

/** Props for Ink's <Text>; an absent color is the terminal's default. */
export interface TextColors {
  readonly color?: string;
  readonly backgroundColor?: string;
  readonly dimColor?: boolean;
  readonly inverse?: boolean;
}

export type BorderColors = Pick<TextColors, 'color' | 'dimColor'>;

export interface Theme {
  readonly text: (tone: Tone, background?: Tone) => TextColors;
  readonly border: BorderColors;
  readonly focusBorder: BorderColors;
  /** The border sides on a grabbed divider. */
  readonly dividerActive: BorderColors;
}

const TRUECOLOR_THEME: Theme = {
  text: (tone, background) => ({
    color: PALETTE[tone],
    ...(background === undefined ? {} : { backgroundColor: PALETTE[background] }),
  }),
  border: { color: PALETTE.border },
  focusBorder: { color: PALETTE.cyan },
  dividerActive: { color: PALETTE.dim },
};

function terminalForeground(color: TerminalColor): BorderColors {
  if (color === 'default') {
    return {};
  }

  return color === 'faint' ? { dimColor: true } : { color };
}

function terminalFill(tone: Tone, background: Tone): TextColors {
  const foreground = terminalForeground(TERMINAL_PALETTE[tone]);
  const fill = TERMINAL_PALETTE[background];
  if (fill === 'default' || fill === 'faint') {
    // Inverse swaps the two colors, so the background given here is the one the glyph shows.
    return tone === 'ink' || foreground.color === undefined
      ? { inverse: true }
      : { backgroundColor: foreground.color, inverse: true };
  }

  return { ...foreground, backgroundColor: fill };
}

const TERMINAL_THEME: Theme = {
  text: (tone, background) =>
    background === undefined ? terminalForeground(TERMINAL_PALETTE[tone]) : terminalFill(tone, background),
  border: terminalForeground(TERMINAL_PALETTE.border),
  focusBorder: terminalForeground(TERMINAL_PALETTE.cyan),
  dividerActive: terminalForeground('default'),
};

const THEMES: Readonly<Record<TuiPalette, Theme>> = { truecolor: TRUECOLOR_THEME, terminal: TERMINAL_THEME };

/** The theme tui.palette names. */
export function themeFor(palette: TuiPalette): Theme {
  return THEMES[palette];
}

export const ThemeContext = createContext<Theme | undefined>(undefined);

/** The theme in effect. Throws outside a ThemeContext provider, so no screen shows fac's own colors by accident. */
export function useTheme(): Theme {
  const theme = useContext(ThemeContext);
  if (theme === undefined) {
    throw new Error('useTheme needs a ThemeContext provider');
  }

  return theme;
}
