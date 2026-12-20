import { describe, expect, it, onTestFinished } from 'vitest';

import type { ControlSession } from './control-session.js';

import { NodePtyLauncher } from '../../process/node-pty-launcher.js';
import { probePid } from '../../tasks/pid-lock-file.js';
import { controlScreenText, waitForControlScreen } from '../../testing/control-screen.js';
import { FakeControlCli } from '../../testing/fake-control-cli.js';
import { withControlSession } from './with-control-session.js';

class LifecycleHarness {
  readonly cli = FakeControlCli.create();
  readonly handlers: (() => void)[] = [];
  unregistered = false;

  constructor() {
    onTestFinished(() => {
      this.cli.remove();
    });
  }

  /** Runs withControlSession; body gets the session and the pid of its process once the program is ready. */
  runUntilReady(body: (session: ControlSession, pid: number) => Promise<void> | void): Promise<void> {
    return withControlSession(
      {
        launcher: new NodePtyLauncher({ killGraceMs: 500 }),
        command: this.cli.command,
        size: { columns: 80, rows: 24 },
        registerExit: handler => {
          this.handlers.push(handler);

          return () => {
            this.unregistered = true;
          };
        },
      },
      async session => {
        if (!(await waitForControlScreen(() => controlScreenText(session.screen()).includes('ready:')))) {
          throw new Error(`timed out waiting for ready; screen:\n${controlScreenText(session.screen())}`);
        }
        const { state } = session;

        if (state.kind !== 'running') {
          throw new Error(`session is ${state.kind}`);
        }
        await body(session, state.pid);
      }
    );
  }
}

describe('withControlSession', () => {
  it('leaves no process once run resolves', async () => {
    const harness = new LifecycleHarness();
    let pid = 0;

    await harness.runUntilReady((_, running) => {
      pid = running;
    });

    expect(pid).toBeGreaterThan(0);
    expect(probePid(pid)).toBe(false);
  });

  it('leaves no process and passes on the error once run rejects', async () => {
    const harness = new LifecycleHarness();
    let pid = 0;

    const result = harness.runUntilReady((_, running) => {
      pid = running;
      throw new Error('boom');
    });

    await expect(result).rejects.toThrow('boom');
    expect(pid).toBeGreaterThan(0);
    expect(probePid(pid)).toBe(false);
  });

  it('hangs up from the exit handler and unregisters it after run', async () => {
    const harness = new LifecycleHarness();
    let handlerCount = 0;
    let endedByHandler = false;
    let unregisteredDuringRun = true;

    await harness.runUntilReady(async (_, pid) => {
      handlerCount = harness.handlers.length;
      harness.handlers[0]?.();
      endedByHandler = await waitForControlScreen(() => !probePid(pid));
      unregisteredDuringRun = harness.unregistered;
    });

    expect(handlerCount).toBe(1);
    expect(endedByHandler).toBe(true);
    expect(unregisteredDuringRun).toBe(false);
    expect(harness.unregistered).toBe(true);
  });
});
