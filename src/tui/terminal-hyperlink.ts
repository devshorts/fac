import { span, type Span } from './styled-text.js';
import type { Tone } from './theme.js';

const SAFE_URL = /^(https?:\/\/|file:\/\/)[\x21-\x7E]+$/;
const BARE_URL = /https?:\/\/[^\s<>()[\]"'`]+/g;
const TRAILING_PUNCTUATION = /[.,;:!?]+$/;
const OSC = '\u001B]';
const BEL = '\u0007';

/**
 * `url` when it is http(s) or file and holds only printable ASCII with no space; else undefined. URLs come
 * from agent output and task files, so an escape byte here would inject terminal control sequences.
 */
export function safeLinkUrl(url: string): string | undefined {
  return SAFE_URL.test(url) ? url : undefined;
}

/** `ESC ] 8 ; ; <url> BEL <text> ESC ] 8 ; ; BEL`. Callers pass a url that passed safeLinkUrl. */
export function osc8(url: string, text: string): string {
  return `${OSC}8;;${url}${BEL}${text}${OSC}8;;${BEL}`;
}

/** Splits plain text into spans, giving each bare http(s) URL its own span with `url` set (tone 'code', underline). */
export function linkifySpans(text: string, tone: Tone): Span[] {
  const spans: Span[] = [];
  let rest = 0;
  for (const match of text.matchAll(BARE_URL)) {
    const url = match[0].replace(TRAILING_PUNCTUATION, '');
    const safe = safeLinkUrl(url);
    if (safe === undefined) continue;
    if (match.index > rest) spans.push(span(text.slice(rest, match.index), tone));
    spans.push(span(safe, 'code', { underline: true, url: safe }));
    rest = match.index + url.length;
  }
  if (rest < text.length) spans.push(span(text.slice(rest), tone));
  return spans;
}
