import type { PullRequestLookup } from './pull-request-lookup.js';

/** PR lookup plus the writes fac makes to a pull request. Implemented by GhPullRequestService. */
export interface PullRequestService extends PullRequestLookup {
  /** `gh pr close <number> --comment <comment>`; throws FactoryError on spawn failure or a non-zero exit. */
  close(input: { number: number; comment: string; cwd: string }): Promise<void>;
}
