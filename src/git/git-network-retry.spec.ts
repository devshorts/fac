import { describe, expect, it } from 'vitest';

import type { GitCommandResult } from './teed-git-command.js';

import { ImmediateTimerScheduler } from '../testing/immediate-timer-scheduler.js';
import { GIT_NETWORK_ATTEMPTS, GIT_RETRY_WAIT_MS, runGitWithRetry } from './git-network-retry.js';

const PASSED: GitCommandResult = { exitCode: 0, stdout: '', stderr: '' };
const REJECTED: GitCommandResult = { exitCode: 1, stdout: '', stderr: 'error: failed to push some refs\n' };

const UNREACHABLE: GitCommandResult = {
  exitCode: 128,
  stdout: '',
  stderr: 'ssh: connect to host h port 22: Connection refused\n',
};

interface ScriptedPush {
  result: GitCommandResult;
  runs: (readonly string[])[];
  waits: number[];
  retries: number[];
}

/** Runs a push whose attempts give `results` in order. */
async function push(...results: GitCommandResult[]): Promise<ScriptedPush> {
  const runs: (readonly string[])[] = [];
  const timers = new ImmediateTimerScheduler();
  const retries: number[] = [];

  const result = await runGitWithRetry(['push'], {
    run: args => {
      const next = results[runs.length];
      runs.push(args);

      return next === undefined ? Promise.reject(new Error('no scripted result left')) : Promise.resolve(next);
    },
    timers,
    onRetry: attempt => retries.push(attempt),
  });

  return { result, runs, waits: timers.delays, retries };
}

describe('runGitWithRetry', () => {
  it('stops retrying once a push succeeds', async () => {
    const { result, runs, waits, retries } = await push(UNREACHABLE, PASSED);

    expect(result).toBe(PASSED);
    expect(runs).toEqual([['push'], ['push']]);
    expect(waits).toEqual([GIT_RETRY_WAIT_MS]);
    expect(retries).toEqual([1]);
  });

  it('does not retry other failures', async () => {
    const { result, runs, waits } = await push(REJECTED);

    expect(result).toBe(REJECTED);
    expect(runs).toHaveLength(1);
    expect(waits).toEqual([]);
  });

  it('stops at a failure that is no longer the network', async () => {
    const { result, runs } = await push(UNREACHABLE, REJECTED);

    expect(result).toBe(REJECTED);
    expect(runs).toHaveLength(2);
  });

  it('gives the last network failure after every attempt', async () => {
    const { result, runs, retries } = await push(UNREACHABLE, UNREACHABLE, UNREACHABLE);

    expect(result).toBe(UNREACHABLE);
    expect(runs).toHaveLength(GIT_NETWORK_ATTEMPTS);
    expect(retries).toEqual([1, 2]);
  });
});
