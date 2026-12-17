import os from 'node:os';
import { describe, expect, it } from 'vitest';

import { processEnvironment } from '../env/process.environment.js';
import { runAttachedShell } from './attached-shell.js';

describe('runAttachedShell', () => {
  function run(command: string, cwd = os.tmpdir()): Promise<number> {
    return runAttachedShell(command, { cwd, env: { ...processEnvironment(), ANSWER: '7' }, stdio: 'ignore' });
  }

  it('resolves to the exit code of a command that sees the environment', async () => {
    expect(await run('exit "$ANSWER"')).toBe(7);
  });

  it('resolves to 1 when a signal killed the command', async () => {
    expect(await run('kill -9 $$')).toBe(1);
  });

  it('rejects when the directory does not exist', async () => {
    await expect(run('true', '/no/such/folder')).rejects.toThrow('Could not start true:');
  });
});
