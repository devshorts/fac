import type { Instance } from 'ink';

import { onStopSignal, type SignalSource } from '../process/stop-signals.js';

/**
 * Waits for the Ink instance to exit and unmounts it on SIGINT or SIGTERM. The listener also keeps Ink's signal-exit
 * from re-raising the signal, so cleanup after the wait, such as closing the web dashboard, still runs.
 */
export async function waitForExitOrStop(instance: Instance, source: SignalSource = process): Promise<void> {
  const offSignals = onStopSignal(() => {
    instance.unmount();
  }, source);

  try {
    await instance.waitUntilExit();
  } finally {
    offSignals();
  }
}
