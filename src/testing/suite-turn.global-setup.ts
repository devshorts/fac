import path from 'node:path';

import { processEnvironment } from '../env/process.environment.js';
import { systemEnv } from '../env/runtime-env.js';
import { systemTimerScheduler } from '../env/timer-scheduler.js';
import { CliGitService } from '../git/cli-git-service.js';
import { probePid } from '../tasks/driver-lock-file.js';
import { SuiteTurn } from './suite-turn.js';

/** Vitest calls it once per run, before the workers start, and calls the result when the run ends. */
export default async function holdSuiteTurn(): Promise<() => void> {
  const repoRoot = new CliGitService(processEnvironment()).mainRepoRoot(process.cwd());

  const turn = await new SuiteTurn({
    lockPath: path.join(repoRoot, '.git', 'test-turn.lock'),
    pid: process.pid,
    isPidAlive: probePid,
    env: systemEnv,
    timers: systemTimerScheduler,
    onWait: lockPath => {
      process.stdout.write(`Another test run of this repo holds ${lockPath}; waiting for it to end.\n`);
    },
  }).take();

  return () => {
    turn?.release();
  };
}
