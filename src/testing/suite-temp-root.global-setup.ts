import os from 'node:os';

import { processEnvironment } from '../env/process.environment.js';
import { probePid } from '../tasks/pid-lock-file.js';
import { SuiteTempRoot } from './suite-temp-root.js';

/**
 * Vitest calls it once per run, before the workers start, and calls the result when the run ends. Workers and the
 * processes they start inherit TMPDIR, so `os.tmpdir()` names the run's root everywhere.
 */
export default function useSuiteTempRoot(): () => void {
  const root = SuiteTempRoot.create({ parent: os.tmpdir(), pid: process.pid, isPidAlive: probePid });
  processEnvironment().TMPDIR = root.dir;

  return () => {
    root.remove();
  };
}
