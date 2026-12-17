import type { PullRequestLookup } from './pull-request-lookup.js';

export const PULL_REQUEST_STATES = ['OPEN', 'CLOSED', 'MERGED'] as const;

export type PullRequestState = (typeof PULL_REQUEST_STATES)[number];

export function isPullRequestState(value: string): value is PullRequestState {
  return (PULL_REQUEST_STATES as readonly string[]).includes(value);
}

export interface PullRequest {
  number: number;
  state: PullRequestState;
}

/** PR lookup plus the writes fac makes to a pull request. Implemented by GhPullRequestService. */
export interface PullRequestService extends PullRequestLookup {
  /**
   * The PR gh resolves `branch` to, which may be closed or merged; undefined when there is none or the repo at `cwd`
   * has no git remote. Throws FactoryError `gh pr view <branch> failed: <reason>` when the lookup fails.
   */
  find(input: { branch: string; cwd: string }): Promise<PullRequest | undefined>;
  /** `gh pr close <number> --comment <comment>`; throws FactoryError on spawn failure or a non-zero exit. */
  close(input: { number: number; comment: string; cwd: string }): Promise<void>;
  /** `gh pr view <number> --json body --jq .body`; throws FactoryError `gh pr view <number> failed: <reason>`. */
  body(input: { number: number; cwd: string }): Promise<string>;
  /** `gh pr edit <number> --body-file -`, the body on stdin; throws FactoryError `gh pr edit <number> failed: <reason>`. */
  setBody(input: { number: number; body: string; cwd: string }): Promise<void>;
  /**
   * `gh stack link --base <base> <number>...`, bottom to top. Returns what gh printed, trimmed. Throws FactoryError
   * `gh stack link failed: <reason>`.
   */
  linkStack(input: { base: string; numbers: readonly number[]; cwd: string }): Promise<string>;
  /** `gh pr edit <number> --title <title>`; throws FactoryError `gh pr edit <number> failed: <reason>`. */
  setTitle(input: { number: number; title: string; cwd: string }): Promise<void>;
}
