import stringWidth from 'string-width';

/** Ink expands a tab to the next stop of this many columns before it wraps, so a tab takes at most this many. */
const INK_TAB_COLUMNS = 8;

/** The most terminal columns Ink can draw `text` in: string-width, plus 8 for each tab. */
export function displayWidth(text: string): number {
  const tabs = text.split('\t').length - 1;

  return stringWidth(text) + tabs * INK_TAB_COLUMNS;
}

/** `text` with spaces added up to `width` columns; unchanged when it is already that wide. */
export function padToWidth(text: string, width: number): string {
  return `${text}${' '.repeat(Math.max(width - displayWidth(text), 0))}`;
}
