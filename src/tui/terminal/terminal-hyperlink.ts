const SAFE_URL = /^(https?:\/\/|file:\/\/)[\x21-\x7E]+$/;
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
