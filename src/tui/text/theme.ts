/** The only hex literals under src/tui. Values from the approved design boards. */
export const PALETTE = {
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
  /** Dark text on cyan and status backgrounds (tab bar fill, status pill). */
  ink: '#0d1117',
} as const;

export type PaletteColor = keyof typeof PALETTE;

/** Every palette entry that may colour text or a span background. */
export type Tone = Exclude<PaletteColor, 'border'>;

export function toneColor(tone: Tone): string {
  return PALETTE[tone];
}

export const BORDER_COLOR: string = PALETTE.border;
export const FOCUS_BORDER_COLOR: string = PALETTE.cyan;
