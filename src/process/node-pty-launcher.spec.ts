import { describe, expect, it, onTestFinished } from 'vitest';

import type { PtyProcess, PtySize } from './pty-launcher.js';

import { FactoryError } from '../engine/errors.js';
import { pollUntil } from '../env/poll-until.js';
import { processEnvironment } from '../env/process.environment.js';
import { systemEnv } from '../env/runtime-env.js';
import { systemTimerScheduler } from '../env/timer-scheduler.js';
import { probePid } from '../tasks/pid-lock-file.js';
import { FakeControlCli } from '../testing/fake-control-cli.js';
import { NodePtyLauncher } from './node-pty-launcher.js';

const SIZE: PtySize = { columns: 100, rows: 30 };

interface SpawnRequest {
  readonly launcher?: NodePtyLauncher;
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd?: string;
}

class PtyHarness {
  output = '';

  constructor(readonly child: PtyProcess) {
    child.onData(data => {
      this.output += data;
    });

    onTestFinished(() => child.kill());
  }

  static spawn({ launcher = new NodePtyLauncher(), command, args, cwd = process.cwd() }: SpawnRequest): PtyHarness {
    return new PtyHarness(launcher.spawn(command, args, { cwd, env: processEnvironment(), size: SIZE }));
  }

  async waitForOutput(pattern: RegExp): Promise<readonly string[]> {
    const seen = await pollUntil(
      { env: systemEnv, timers: systemTimerScheduler },
      { until: () => pattern.test(this.output), everyMs: 20, timeoutMs: 10_000 }
    );

    if (!seen) {
      throw new Error(`${String(pattern)} never appeared in ${JSON.stringify(this.output)}`);
    }

    return [...(this.output.match(pattern) ?? [])];
  }
}

describe('NodePtyLauncher', () => {
  it('runs the command in a 30x100 pty', async () => {
    const harness = PtyHarness.spawn({ command: 'sh', args: ['-c', 'stty size; tty'] });

    const code = await harness.child.exited;

    await harness.waitForOutput(/\/dev\//);
    expect(harness.output).toContain('30 100');
    expect(code).toBe(0);
  });

  it('resize reaches the child', async () => {
    const cli = FakeControlCli.create();

    onTestFinished(() => {
      cli.remove();
    });

    const { command, args, cwd } = cli.command;
    const harness = PtyHarness.spawn({ command, args, cwd });
    await harness.waitForOutput(/ready:/);

    harness.child.resize({ columns: 90, rows: 20 });

    expect(await harness.waitForOutput(/size:\d+x\d+/)).toEqual(['size:90x20']);
  });

  it('kill ends the whole group', async () => {
    const harness = PtyHarness.spawn({ command: 'sh', args: ['-c', 'sleep 300 & echo "bg:$!"; wait'] });
    const background = Number((await harness.waitForOutput(/bg:(\d+)/))[1]);

    await harness.child.kill();

    expect(probePid(background)).toBe(false);
  });

  it('kill escalates to SIGKILL', async () => {
    const harness = PtyHarness.spawn({
      launcher: new NodePtyLauncher({ killGraceMs: 200 }),
      command: 'sh',
      args: ['-c', "trap '' HUP; echo ready; sleep 300"],
    });

    await harness.waitForOutput(/ready/);

    await harness.child.kill();

    expect(probePid(harness.child.pid)).toBe(false);
    await expect(harness.child.kill()).resolves.toBeUndefined();
  });

  it('reports a missing command', () => {
    const launcher = new NodePtyLauncher();
    const options = { cwd: process.cwd(), env: processEnvironment(), size: SIZE };

    expect(() => launcher.spawn('/nonexistent/x', [], options)).toThrow(FactoryError);

    expect(() => launcher.spawn('definitely-not-a-command-fac', [], options)).toThrow(
      'command not found: definitely-not-a-command-fac'
    );
  });
});
