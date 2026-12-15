import type { PullRequestLookup } from './pull-request-lookup.js';

export type PullRequestState = 'OPEN' | 'CLOSED' | 'MERGED';

export interface PullRequest {
  number: number;
  state: PullRequestState;
}

/** PR lookup plus the writes fac makes to a pull request. Implemented by GhPullRequestService. */
export interface PullRequestService extends PullRequestLookup {
  /**
   * The PR gh resolves `branch` to, which may be closed or merged; undefined when there is none or gh fails.
   * Never throws.
   */
  find(input: { branch: string; cwd: string }): Promise<PullRequest | undefined>;
  /** `gh pr close <number> --comment <comment>`; throws FactoryError on spawn failure or a non-zero exit. */
  close(input: { number: number; comment: string; cwd: string }): Promise<void>;
}
