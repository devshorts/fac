import { describe, expect, it, onTestFinished } from 'vitest';

import type { PtySize } from '../../process/pty-launcher.js';
import type { TerminalScreen } from './terminal-screen.js';

import { pollUntil } from '../../env/poll-until.js';
import { systemEnv } from '../../env/runtime-env.js';
import { systemTimerScheduler } from '../../env/timer-scheduler.js';
import { NodePtyLauncher } from '../../process/node-pty-launcher.js';
import { probePid } from '../../tasks/pid-lock-file.js';
import { FakeControlCli } from '../../testing/fake-control-cli.js';
import { ScriptedPtyLauncher } from '../../testing/scripted-pty-launcher.js';
import { type ControlCommand, controlCommand, ControlSession } from './control-session.js';

const SIZE: PtySize = { columns: 80, rows: 24 };

class SessionHarness {
  readonly cli = FakeControlCli.create();
  readonly session: ControlSession;

  get pid(): number {
    const { state } = this.session;

    if (state.kind !== 'running') {
      throw new Error(`session is ${state.kind}`);
    }

    return state.pid;
  }

  get text(): string {
    return screenText(this.session.screen());
  }

  constructor(command: Partial<ControlCommand> = {}) {
    this.session = ControlSession.start({
      launcher: new NodePtyLauncher({ killGraceMs: 500 }),
      command: { ...this.cli.command, ...command },
      size: SIZE,
    });

    onTestFinished(async () => {
      await this.session.dispose();
      this.cli.remove();
    });
  }

  async waitFor(until: () => boolean, what: string): Promise<void> {
    if (!(await waitUntil(until))) {
      throw new Error(`timed out waiting for ${what}; screen:\n${this.text}`);
    }
  }

  async waitForText(text: string): Promise<void> {
    await this.waitFor(() => this.text.includes(text), `"${text}" to appear`);
  }
}

function waitUntil(until: () => boolean): Promise<boolean> {
  return pollUntil({ env: systemEnv, timers: systemTimerScheduler }, { until, everyMs: 20, timeoutMs: 10_000 });
}

/** Rows joined without separators, so text wrapped over rows stays contiguous. */
function screenText(screen: TerminalScreen): string {
  return screen.lines.map(runs => runs.map(run => run.text).join('')).join('');
}

describe('ControlSession', () => {
  it('shows the command first screen', async () => {
    const harness = new SessionHarness();

    await harness.waitForText('ready:80x24');

    expect(harness.text).toContain(`cwd:${harness.cli.dir}`);
  });

  it('keeps parsing while nobody renders', async () => {
    const harness = new SessionHarness();
    await harness.waitForText('ready:');
    const before = harness.session.version;

    harness.session.write('abc');

    await harness.waitForText('got:"abc"');

    expect(harness.session.version).toBeGreaterThan(before);
  });

  it('notifies subscribers and stops after unsubscribe', async () => {
    const harness = new SessionHarness();
    let calls = 0;

    const unsubscribe = harness.session.subscribe(() => {
      calls += 1;
    });

    await harness.waitForText('ready:');
    unsubscribe();
    const seen = calls;
    harness.session.write('x');
    await harness.waitForText('got:"x"');

    expect(seen).toBeGreaterThan(0);
    expect(calls).toBe(seen);
  });

  it('resizes emulator and pty', async () => {
    const harness = new SessionHarness();
    await harness.waitForText('ready:');

    harness.session.resize({ columns: 100, rows: 30 });

    expect(harness.session.screen().columns).toBe(100);
    expect(harness.session.screen().lines).toHaveLength(30);
    await harness.waitForText('size:100x30');
  });

  it('reports the exit and restarts', async () => {
    const harness = new SessionHarness();
    await harness.waitForText('ready:');
    const firstPid = harness.pid;

    harness.session.write('q');
    await harness.waitFor(() => harness.session.state.kind === 'ended', 'the session to end');
    const ended = harness.session.state;
    harness.session.restart();

    expect(ended).toEqual({ kind: 'ended', exitCode: 3 });
    expect(harness.pid).not.toBe(firstPid);
    expect(harness.text).not.toContain('last');
    await harness.waitForText('ready:');
  });

  it('ended means parsed', async () => {
    const harness = new SessionHarness();
    await harness.waitForText('ready:');

    harness.session.write('q');
    await harness.waitFor(() => harness.session.state.kind === 'ended', 'the session to end');

    expect(harness.text).toContain('last');
  });

  it.each(['/nonexistent/x', 'definitely-not-a-command-fac'])('fails without throwing for %s', command => {
    const harness = new SessionHarness({ command });

    expect(harness.session.state).toEqual({ kind: 'failed', message: `command not found: ${command}` });
  });

  it('output from the old process after restart does not reach the new screen', async () => {
    const launcher = new ScriptedPtyLauncher();

    const session = ControlSession.start({
      launcher,
      command: { command: 'claude', args: [], cwd: '/', env: {} },
      size: SIZE,
    });

    onTestFinished(() => session.dispose());
    launcher.child(0).exit(0);
    const ended = await waitUntil(() => session.state.kind === 'ended');

    session.restart();
    launcher.child(0).emit('MARKER');
    launcher.child(1).emit('fresh');
    const fresh = await waitUntil(() => screenText(session.screen()).includes('fresh'));

    expect([ended, fresh]).toEqual([true, true]);
    expect(screenText(session.screen())).not.toContain('MARKER');
    expect(session.state).toEqual({ kind: 'running', pid: launcher.child(1).pid });
  });

  it('exit after dispose does not throw', async () => {
    const harness = new SessionHarness();
    await harness.waitForText('ready:');

    harness.session.write('q');

    await expect(harness.session.dispose()).resolves.toBeUndefined();
  });

  it('dispose leaves no process', async () => {
    const harness = new SessionHarness();
    await harness.waitForText('ready:');
    const { pid } = harness;

    await harness.session.dispose();

    expect(probePid(pid)).toBe(false);
  });

  it('dispose after restart leaves no process of the earlier group', async () => {
    const harness = new SessionHarness();
    await harness.waitForText('ready:');
    harness.session.write('b');
    await harness.waitForText('bg:');
    const background = Number(/bg:(\d+)/.exec(harness.text)?.[1]);

    onTestFinished(() => {
      if (probePid(background)) {
        process.kill(background, 'SIGKILL');
      }
    });

    harness.session.write('q');
    await harness.waitFor(() => harness.session.state.kind === 'ended', 'the session to end');

    harness.session.restart();
    await harness.session.dispose();

    expect(probePid(background)).toBe(false);
  });

  it('a rejected restart kill still lets dispose resolve', async () => {
    const launcher = new ScriptedPtyLauncher();

    const session = ControlSession.start({
      launcher,
      command: { command: 'claude', args: [], cwd: '/', env: {} },
      size: SIZE,
    });

    launcher.child(0).killError = new Error('kill failed');
    launcher.child(0).exit(0);
    await waitUntil(() => session.state.kind === 'ended');
    session.restart();

    await expect(session.dispose()).resolves.toBeUndefined();
  });

  it('hangUpNow leaves no process', async () => {
    const harness = new SessionHarness();
    await harness.waitForText('ready:');
    const { pid } = harness;

    harness.session.hangUpNow();

    await harness.waitFor(() => !probePid(pid), 'the process to end');

    expect(probePid(pid)).toBe(false);
  });

  it('follows cursor visibility', async () => {
    const harness = new SessionHarness();
    await harness.waitForText('ready:');
    const shown = harness.session.screen().cursor.visible;

    harness.session.write('h');

    await harness.waitFor(() => !harness.session.screen().cursor.visible, 'the cursor to hide');
    expect(shown).toBe(true);
  });

  it('combined mode reset hides the cursor', async () => {
    const harness = new SessionHarness();
    await harness.waitForText('ready:');

    harness.session.write('c');

    await harness.waitFor(() => !harness.session.screen().cursor.visible, 'the cursor to hide');

    expect(harness.session.screen().cursor.visible).toBe(false);
  });
});

describe('controlCommand', () => {
  it('runs the configured program with its arguments in the repo root', () => {
    const env = { PATH: '/usr/bin' };

    const command = controlCommand({ command: 'claude', args: ['/factory'] }, '/repo', env);

    expect(command).toEqual({ command: 'claude', args: ['/factory'], cwd: '/repo', env });
  });
});
