import type { GitCommandResult } from './teed-git-command.js';

import { type TimerScheduler, waitFor } from '../env/timer-scheduler.js';
import { classifyGitFailure } from './git-failure.js';

export const GIT_NETWORK_ATTEMPTS = 3;
export const GIT_RETRY_WAIT_MS = 3_000;

export interface GitRetryDeps {
  run: (args: readonly string[]) => Promise<GitCommandResult>;
  timers: TimerScheduler;
  /** Called before each wait; attempt is the 1-based attempt that failed. */
  onRetry: (attempt: number) => void;
}

/** Returns the first success, the first failure that is not the network's, or the last network failure. */
export async function runGitWithRetry(args: readonly string[], deps: GitRetryDeps): Promise<GitCommandResult> {
  for (let attempt = 1; ; attempt += 1) {
    const result = await deps.run(args);
    const isRetryable = result.exitCode !== 0 && classifyGitFailure(result.stderr) === 'network';
    if (!isRetryable || attempt === GIT_NETWORK_ATTEMPTS) {
      return result;
    }

    deps.onRetry(attempt);
    await waitFor(deps.timers, GIT_RETRY_WAIT_MS);
  }
}
