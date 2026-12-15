import { onExit } from 'signal-exit';

/** Button press/release (1000), motion while a button is held (1002), SGR coordinates (1006); off in reverse order. */
export const MOUSE_REPORTING_ON = '\u001B[?1000h\u001B[?1002h\u001B[?1006h';
export const MOUSE_REPORTING_OFF = '\u001B[?1006l\u001B[?1002l\u001B[?1000l';

/** What App needs to switch reporting; the toggle-mouse action and the config read through it. */
export interface MouseModeControl {
  readonly enabled: boolean;
  setEnabled(enabled: boolean): void;
}

/** Writes MOUSE_REPORTING_ON/OFF through `write`; setEnabled is idempotent. */
export class TerminalMouseMode implements MouseModeControl {
  get enabled(): boolean {
    return this.on;
  }

  private on = false;

  constructor(private readonly write: (sequence: string) => void) {}

  setEnabled(enabled: boolean): void {
    if (enabled === this.on) {
      return;
    }
    this.on = enabled;
    this.write(enabled ? MOUSE_REPORTING_ON : MOUSE_REPORTING_OFF);
  }
}

function registerWithSignalExit(handler: () => void): () => void {
  return onExit(() => {
    handler();
  });
}

/**
 * Registers `mode.setEnabled(false)` with `register` (default: signal-exit's onExit, which fires on normal
 * exit, uncaught exceptions, SIGINT, SIGTERM and SIGHUP). Returns the unregister function.
 */
export function restoreMouseOnExit(
  mode: MouseModeControl,
  register: (handler: () => void) => () => void = registerWithSignalExit
): () => void {
  return register(() => {
    mode.setEnabled(false);
  });
}
