import { PALETTE, type PaletteColor } from '../../views/palette.js';

/** Every palette entry that may colour text or a span background. */
export type Tone = Exclude<PaletteColor, 'border'>;

export function toneColor(tone: Tone): string {
  return PALETTE[tone];
}

export const BORDER_COLOR: string = PALETTE.border;
export const FOCUS_BORDER_COLOR: string = PALETTE.cyan;
/** The dashboard divider while it is grabbed: a step brighter than BORDER_COLOR. */
export const DIVIDER_ACTIVE_COLOR: string = PALETTE.dim;
