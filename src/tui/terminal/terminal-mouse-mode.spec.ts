import type { SuspendTerminal, TerminalSuspension } from 'ink';

import os from 'node:os';
import { describe, expect, it } from 'vitest';

import { suspendingHandoff } from '../editor-launch.js';
import {
  MOUSE_REPORTING_OFF,
  MOUSE_REPORTING_ON,
  restoreMouseOnExit,
  TerminalMouseMode,
} from './terminal-mouse-mode.js';

function recordingMode(): { mode: TerminalMouseMode; writes: string[] } {
  const writes: string[] = [];

  return { mode: new TerminalMouseMode(sequence => void writes.push(sequence)), writes };
}

describe('TerminalMouseMode', () => {
  it('starts off and writes nothing until enabled', () => {
    const { mode, writes } = recordingMode();

    expect(mode.enabled).toBe(false);
    expect(writes).toEqual([]);
  });

  it.each([
    { name: 'enabling twice writes ON once', steps: [true, true], expected: [MOUSE_REPORTING_ON] },
    { name: 'disabling while off writes nothing', steps: [false], expected: [] },
    {
      name: 'on then off writes ON then OFF',
      steps: [true, false, false],
      expected: [MOUSE_REPORTING_ON, MOUSE_REPORTING_OFF],
    },
  ])('$name', ({ steps, expected }) => {
    const { mode, writes } = recordingMode();

    steps.forEach(enabled => {
      mode.setEnabled(enabled);
    });

    expect(writes).toEqual(expected);
    expect(mode.enabled).toBe(steps.at(-1));
  });
});

describe('restoreMouseOnExit', () => {
  it('registers a handler that turns reporting off, and returns the unregister function', () => {
    const { mode, writes } = recordingMode();
    const handlers: (() => void)[] = [];
    let unregistered = false;
    mode.setEnabled(true);

    const unregister = restoreMouseOnExit(mode, handler => {
      handlers.push(handler);

      return () => {
        unregistered = true;
      };
    });

    handlers.forEach(handler => {
      handler();
    });

    unregister();

    expect(writes).toEqual([MOUSE_REPORTING_ON, MOUSE_REPORTING_OFF]);
    expect(unregistered).toBe(true);
  });
});

/** A SuspendTerminal that runs the callback in place, calling `beforeRun` first. */
function inPlaceSuspend(beforeRun: () => void = () => undefined): SuspendTerminal {
  function suspend(callback: () => Promise<void> | void): Promise<void>;
  function suspend(): Promise<TerminalSuspension>;
  async function suspend(callback?: () => Promise<void> | void): Promise<TerminalSuspension | void> {
    beforeRun();
    if (callback !== undefined) {
      await callback();

      return undefined;
    }

    return { resume: () => Promise.resolve(), [Symbol.asyncDispose]: () => Promise.resolve() };
  }

  return suspend;
}

describe('suspendingHandoff', () => {
  const runCallback = inPlaceSuspend();

  it('turns reporting off around the child process and back on after it', async () => {
    const { mode, writes } = recordingMode();
    mode.setEnabled(true);
    const seenWhileRunning: boolean[] = [];
    const watching = inPlaceSuspend(() => seenWhileRunning.push(mode.enabled));

    const exitCode = await suspendingHandoff(watching, mode).run(['true'], os.tmpdir());

    expect(exitCode).toBe(0);
    expect(seenWhileRunning).toEqual([false]);
    expect(writes).toEqual([MOUSE_REPORTING_ON, MOUSE_REPORTING_OFF, MOUSE_REPORTING_ON]);
  });

  it('leaves reporting off when it was off before', async () => {
    const { mode, writes } = recordingMode();

    await suspendingHandoff(runCallback, mode).run(['true'], os.tmpdir());

    expect(writes).toEqual([]);
    expect(mode.enabled).toBe(false);
  });

  it('restores reporting when the child cannot start', async () => {
    const { mode } = recordingMode();
    mode.setEnabled(true);

    await expect(suspendingHandoff(runCallback, mode).run(['fac-no-such-command'], os.tmpdir())).rejects.toThrow(
      /Could not start fac-no-such-command/
    );

    expect(mode.enabled).toBe(true);
  });
});

describe('reporting sequences', () => {
  it('turns on button reporting, motion while a button is held and SGR coordinates, and turns them off in reverse order', () => {
    expect(MOUSE_REPORTING_ON).toBe('\u001B[?1000h\u001B[?1002h\u001B[?1006h');
    expect(MOUSE_REPORTING_OFF).toBe('\u001B[?1006l\u001B[?1002l\u001B[?1000l');
  });
});
