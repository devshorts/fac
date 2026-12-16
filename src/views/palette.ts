/** Hex values shared by the TUI theme and the web dashboard. Values from the approved design boards. */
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
  /** Every other run in a bar of stage times; a fill only, too dark for text. */
  greenDark: '#2ea05a',
  /** Hunk headers of a diff. */
  hunk: '#5fa8b8',
  /** Dark text on cyan and status backgrounds, and the web page background. */
  ink: '#0d1117',
} as const;

export type PaletteColor = keyof typeof PALETTE;
