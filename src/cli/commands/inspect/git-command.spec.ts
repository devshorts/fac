import { describe, expect, it } from 'vitest';

import { FactoryError } from '../../../engine/errors.js';
import { BrokenGitSetup } from '../../../testing/broken-git-setup.js';
import { closedLocalPort } from '../../../testing/local-port.js';
import { RecordingCliContext } from '../../../testing/recording-cli-context.js';
import { buildProgram } from '../../program.js';

async function facGit(setup: BrokenGitSetup, ...args: string[]): Promise<RecordingCliContext> {
  const openApp = () => {
    throw new Error('fac git must not open the app');
  };

  const context = new RecordingCliContext(openApp, { cwd: setup.repo.root });
  await buildProgram(context).parseAsync(['git', '--', ...args], { from: 'user' });

  return context;
}

describe('fac git', () => {
  it('passes every argument after -- to git and prints nothing when it succeeds', async () => {
    const setup = BrokenGitSetup.create();

    const context = await facGit(setup, 'commit', '--allow-empty', '-m', 'empty work');

    expect(setup.repo.git('log', '-1', '--format=%s')).toBe('empty work');
    expect(context.gitRuns).toEqual([['commit', '--allow-empty', '-m', 'empty work']]);
    expect(context.err).toEqual([]);
    expect(context.exitCodes).toEqual([]);
  });

  it('retries an unreachable remote, then reports it', async () => {
    const remote = `http://127.0.0.1:${await closedLocalPort()}/x`;

    const context = await facGit(BrokenGitSetup.create(), 'push', remote, 'main');

    expect(context.gitRuns).toHaveLength(3);
    expect(context.timers.delays).toEqual([3000, 3000]);

    expect(context.err.slice(0, 2)).toEqual([
      'git push failed on the network (attempt 1 of 3); trying again in 3 s',
      'git push failed on the network (attempt 2 of 3); trying again in 3 s',
    ]);

    expect(context.err.at(-1)).toMatch(/^BLOCKED: git push failed: fatal: unable to access 'http:\/\/127\.0\.0\.1/);
    expect(context.exitCodes).toEqual([128]);
  });

  it('reports a rejected commit after one attempt', async () => {
    const setup = BrokenGitSetup.create();
    setup.rejectHook('pre-commit', 'lint found 2 problems');

    const context = await facGit(setup, 'commit', '--allow-empty', '-m', 'work');

    expect(setup.attempts()).toBe(1);
    expect(context.timers.delays).toEqual([]);
    expect(context.err).toEqual(['BLOCKED: git commit failed: lint found 2 problems']);
    expect(context.exitCodes).toEqual([1]);
  });

  it.each(['fetch', '-c'])('rejects %s', async first => {
    await expect(facGit(BrokenGitSetup.create(), first)).rejects.toThrow(
      new FactoryError(`fac git runs only commit and push, not "${first}"`)
    );
  });
});
