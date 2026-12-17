import { spawn, type StdioOptions } from 'node:child_process';
import { once } from 'node:events';

import { errorMessage, FactoryError } from '../engine/errors.js';

export interface AttachedShellOptions {
  cwd: string;
  env: NodeJS.ProcessEnv;
  stdio: StdioOptions;
}

/** Runs `sh -c command` in this process group; resolves to the exit code, 1 when a signal killed it. */
export async function runAttachedShell(command: string, options: AttachedShellOptions): Promise<number> {
  const child = spawn('sh', ['-c', command], options);
  try {
    const [exitCode] = (await once(child, 'close')) as [number | null];

    return exitCode ?? 1;
  } catch (error) {
    throw new FactoryError(`Could not start ${command}: ${errorMessage(error)}`);
  }
}
