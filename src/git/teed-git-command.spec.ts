import { PassThrough } from 'node:stream';
import { text } from 'node:stream/consumers';
import { describe, expect, it } from 'vitest';

import { FactoryError } from '../engine/errors.js';
import { processEnvironment } from '../env/process.environment.js';
import { BrokenGitSetup } from '../testing/broken-git-setup.js';
import { type GitCommandResult, runTeedGit } from './teed-git-command.js';

interface TeedRun {
  result: GitCommandResult;
  stdout: string;
  stderr: string;
}

async function run(args: string[], env: NodeJS.ProcessEnv = processEnvironment()): Promise<TeedRun> {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const printed = Promise.all([text(stdout), text(stderr)]);

  const result = await runTeedGit(args, { cwd: BrokenGitSetup.create().repo.root, env, stdout, stderr });
  stdout.end();
  stderr.end();
  const [out, err] = await printed;

  return { result, stdout: out, stderr: err };
}

describe('runTeedGit', () => {
  it('copies stdout and returns it with exit code 0', async () => {
    const { result, stdout } = await run(['rev-parse', '--abbrev-ref', 'HEAD']);

    expect(result).toEqual({ exitCode: 0, stdout: 'main\n', stderr: '' });
    expect(stdout).toBe('main\n');
  });

  it("copies stderr and returns git's exit code", async () => {
    const { result, stderr } = await run(['rev-parse', '--verify', 'no-such-ref']);

    expect(result.exitCode).toBe(128);
    expect(result.stderr).toContain('fatal:');
    expect(stderr).toBe(result.stderr);
  });

  it('ends the copied stderr with a newline when git does not', async () => {
    const { result, stderr } = await run(['-c', 'alias.partial=!printf partial >&2; exit 3', 'partial']);

    expect(result.exitCode).toBe(3);
    expect(stderr).toBe('partial\n');
  });

  it('gives exit code 1 when a signal kills git', async () => {
    const { result } = await run(['-c', 'alias.die=!kill -9 $PPID', 'die']);

    expect(result.exitCode).toBe(1);
  });

  it('rejects when git cannot start', async () => {
    await expect(run(['status'], { PATH: '/nonexistent' })).rejects.toThrow(FactoryError);
  });
});
