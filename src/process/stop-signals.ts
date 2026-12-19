const STOP_SIGNALS = ['SIGINT', 'SIGTERM'] as const;

/** The part of process that onStopSignal listens on; tests pass an EventEmitter. */
export interface SignalSource {
  on(signal: NodeJS.Signals, listener: () => void): unknown;
  off(signal: NodeJS.Signals, listener: () => void): unknown;
}

/**
 * Calls stop once on the first SIGINT or SIGTERM and returns a function that unregisters it. While registered, the
 * listener replaces Node's default exit so cleanup can run.
 */
export function onStopSignal(stop: () => void, source: SignalSource = process): () => void {
  const unregister = (): void => {
    for (const signal of STOP_SIGNALS) {
      source.off(signal, onSignal);
    }
  };

  function onSignal(): void {
    unregister();
    stop();
  }

  for (const signal of STOP_SIGNALS) {
    source.on(signal, onSignal);
  }

  return unregister;
}
