import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { GroupProcess, SpawnOptions } from './process-launcher.js';

import { processEnvironment } from '../env/process.environment.js';
import { SettableClockEnv } from '../testing/settable-clock-env.js';
import { LoggedShellRunner } from './logged-shell-runner.js';
import { NodeProcessLauncher } from './node-process-launcher.js';

class ExitObservingLauncher extends NodeProcessLauncher {
  leaderExited = false;

  override spawn(command: string, args: string[], options: SpawnOptions): GroupProcess {
    const child = super.spawn(command, args, options);

    void child.exited.then(() => {
      this.leaderExited = true;
    });

    return child;
  }
}

const STAMP = '2026-12-17T21:09:05.000Z';

describe('LoggedShellRunner', () => {
  const runner = new LoggedShellRunner(
    new NodeProcessLauncher({ environment: processEnvironment(), killGraceMs: 300 }),
    new SettableClockEnv(new Date(STAMP)),
    { orphanGraceMs: 200 }
  );

  let dir: string;
  let logPath: string;

  beforeEach(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fac-shell-')));
    logPath = path.join(dir, 'runs', 'r1.jsonl');
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function run(command: string, shouldStop: () => boolean = () => false, shellRunner = runner) {
    return shellRunner.run({ command, cwd: dir, env: { FAC_NAME: 'fac' }, logPath, shouldStop, pollMs: 20 });
  }

  function loggedLines(): unknown[] {
    return fs
      .readFileSync(logPath, 'utf8')
      .trim()
      .split('\n')
      .map((line): unknown => JSON.parse(line));
  }

  it('logs each line as JSONL with its stream', async () => {
    const result = await run('echo "hello $FAC_NAME"; echo oops >&2; pwd');

    expect(result.exitCode).toBe(0);
    expect(result.stopped).toBe(false);
    expect(loggedLines()).toHaveLength(3);
    expect(loggedLines()).toContainEqual({ stream: 'stdout', text: 'hello fac', at: STAMP });
    expect(loggedLines()).toContainEqual({ stream: 'stderr', text: 'oops', at: STAMP });
    expect(loggedLines()).toContainEqual({ stream: 'stdout', text: dir, at: STAMP });
  });

  it('stamps each line with the injected clock', async () => {
    await run('echo out; echo err >&2');

    expect(loggedLines()).toEqual(
      expect.arrayContaining([
        { stream: 'stdout', text: 'out', at: STAMP },
        { stream: 'stderr', text: 'err', at: STAMP },
      ])
    );

    expect(loggedLines()).toHaveLength(2);
  });

  it('returns the exit code and the last 40 lines', async () => {
    const result = await run('seq 1 100; exit 7');

    expect(result.exitCode).toBe(7);
    expect(result.tail).toHaveLength(40);
    expect(result.tail[0]).toBe('61');
    expect(result.tail.at(-1)).toBe('100');
  });

  it('kills the command when shouldStop turns true', async () => {
    const hasStarted = () => fs.existsSync(logPath) && fs.readFileSync(logPath, 'utf8').includes('started');

    const result = await run('echo started; exec sleep 30', hasStarted);

    expect(result.stopped).toBe(true);
    expect(result.exitCode).toBe(128 + os.constants.signals.SIGTERM);
    expect(result.tail).toEqual(['started']);
  });

  it('kills a background child holding stdout open once the grace period after exit passes', async () => {
    const startedAt = performance.now();

    const result = await run('echo hi; sleep 30 &');

    expect(result).toEqual({ exitCode: 0, stopped: false, tail: ['hi'] });
    expect(performance.now() - startedAt).toBeLessThan(3000);
  });

  it('stops a background child holding stdout open after the leader exited', async () => {
    const launcher = new ExitObservingLauncher({ environment: processEnvironment(), killGraceMs: 300 });

    const patientRunner = new LoggedShellRunner(launcher, new SettableClockEnv(new Date(STAMP)), {
      orphanGraceMs: 60000,
    });

    const result = await run('echo hi; sleep 30 &', () => launcher.leaderExited, patientRunner);

    expect(result).toEqual({ exitCode: 0, stopped: true, tail: ['hi'] });
  });
});
