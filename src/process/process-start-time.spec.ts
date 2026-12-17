import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { describe, expect, it, onTestFinished } from 'vitest';

import { systemEnv } from '../env/runtime-env.js';
import { requiredValue } from '../testing/required-value.js';
import { processStartedAt } from './process-start-time.js';

const CLOCK_TOLERANCE_MS = 2000;

async function startSleeper(): Promise<ChildProcess> {
  const child = spawn('sleep', ['30'], { stdio: 'ignore' });

  onTestFinished(() => {
    child.kill('SIGKILL');
  });

  await once(child, 'spawn');

  return child;
}

describe('processStartedAt', () => {
  it('says when a live process started', async () => {
    const spawnedAt = systemEnv.now().getTime();
    const child = await startSleeper();

    const startedAt = requiredValue(processStartedAt(requiredValue(child.pid, 'pid')), 'start time');

    expect(Math.abs(startedAt.getTime() - spawnedAt)).toBeLessThanOrEqual(CLOCK_TOLERANCE_MS);
  });

  it('is undefined for a process that has exited', async () => {
    const child = await startSleeper();
    const exited = once(child, 'exit');

    child.kill('SIGKILL');
    await exited;

    expect(processStartedAt(requiredValue(child.pid, 'pid'))).toBeUndefined();
  });
});
