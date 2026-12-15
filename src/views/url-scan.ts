/** Quotes, brackets and parentheses end the URL, so JSON and markdown around it never join the match. */
const BARE_URL = /https?:\/\/[^\s<>()[\]"'`]+/g;
const TRAILING_PUNCTUATION = /[.,;:!?]+$/;

/** A GitHub pull URL; group 1 is the number. Same stop characters as BARE_URL, and no slash in owner or repo. */
export const PULL_URL = /https:\/\/github\.com\/[^/\s<>()[\]"'`]+\/[^/\s<>()[\]"'`]+\/pull\/(\d+)/g;

export interface FoundUrl {
  readonly url: string;
  /** Offset of the URL in the scanned text. */
  readonly index: number;
}

/** Every bare http(s) URL in `text`, in order, with sentence punctuation trimmed off the end. */
export function scanUrls(text: string): FoundUrl[] {
  return [...text.matchAll(BARE_URL)].map(match => ({
    url: match[0].replace(TRAILING_PUNCTUATION, ''),
    index: match.index,
  }));
}
