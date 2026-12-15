export type PullRequestState = 'open' | 'merged' | 'closed';

export interface PullRequestRef {
  readonly number: number;
  readonly url: string;
  /** undefined unless some text states it. */
  readonly state: PullRequestState | undefined;
}

/** Quotes, brackets and parentheses end the URL, so JSON and markdown around it never join the match. */
export const PULL_URL = /https:\/\/github\.com\/[^/\s"'<>()[\]]+\/[^/\s"'<>()[\]]+\/pull\/(\d+)/g;

const STATE_PHRASES: readonly { readonly pattern: RegExp; readonly state: PullRequestState }[] = [
  { pattern: /merged pull request/gi, state: 'merged' },
  { pattern: /closed pull request/gi, state: 'closed' },
  { pattern: /pull request already exists|creating pull request|created pull request/gi, state: 'open' },
];

interface Found<T> {
  readonly text: number;
  readonly offset: number;
  readonly value: T;
}

function lastOf<T>(found: readonly Found<T>[]): T | undefined {
  return found.toSorted((a, b) => a.text - b.text || a.offset - b.offset).at(-1)?.value;
}

function matchesIn<T>(texts: readonly string[], pattern: RegExp, value: (match: RegExpExecArray) => T): Found<T>[] {
  return texts.flatMap((text, index) =>
    [...text.matchAll(pattern)].map((match) => ({ text: index, offset: match.index, value: value(match) })),
  );
}

/**
 * The last GitHub pull URL in `texts` (in order) and the state from the last state phrase:
 * merged / closed pull request, or pull request already exists / creating / created -> open.
 */
export function findPullRequest(texts: readonly string[]): PullRequestRef | undefined {
  const url = lastOf(matchesIn(texts, PULL_URL, (match) => ({ url: match[0], number: Number(match[1]) })));
  if (url === undefined) return undefined;
  const states = STATE_PHRASES.flatMap(({ pattern, state }) => matchesIn(texts, pattern, () => state));
  return { number: url.number, url: url.url, state: lastOf(states) };
}
