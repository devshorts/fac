export interface PullRequestLookup {
  /** Number of the PR whose head is `branch`; undefined when there is none or gh fails. Never throws. */
  numberFor(input: { branch: string; cwd: string }): Promise<number | undefined>;
}
