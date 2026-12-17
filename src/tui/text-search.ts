import { truncateText } from './text/word-wrap.js';

/** Whether a value contains `text`, ignoring case and spaces around `text`; true for empty text. */
export function containsText(values: readonly string[], text: string): boolean {
  const wanted = text.trim().toLowerCase();

  return values.some(value => value.toLowerCase().includes(wanted));
}

/** `No <noun> matches "<text>".` cut to `width` columns. */
export function noMatchText(
  noun: 'file' | 'task',
  { text, width }: { readonly text: string; readonly width: number }
): string {
  return truncateText(`No ${noun} matches "${text}".`, width);
}
