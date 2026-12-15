import { PALETTE } from '../../src/views/palette.js';

/** Web-only values beside the shared PALETTE: secondary text, raised surfaces, row dividers and empty segments. */
const WEB_COLORS = {
  muted: '#8b949e',
  surface: '#161b22',
  divider: '#1f2630',
  segment: '#21262d',
} as const;

/** CSS custom properties (--cyan, --muted, ...) that styles.css reads; the only hex values the page uses. */
export const PALETTE_VARIABLES: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries({ ...PALETTE, ...WEB_COLORS }).map(([name, value]) => [`--${name}`, value])
);

export function applyPalette(element: HTMLElement): void {
  Object.entries(PALETTE_VARIABLES).forEach(([name, value]) => {
    element.style.setProperty(name, value);
  });
}
