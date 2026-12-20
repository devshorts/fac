import { useState } from 'react';

interface PolledValue<T> {
  readonly read: () => T;
  readonly tick: number;
  readonly value: T;
}

/**
 * The value of `read`, read again in the render that sees a new `tick` or a new `read`, and once per change: the state
 * set during that render makes React render again with the stored value. `read` must come from useCallback, else every
 * render reads.
 */
export function usePolledRead<T>(read: () => T, tick: number): T {
  const [stored, setStored] = useState<PolledValue<T>>(() => ({ read, tick, value: read() }));

  if (stored.read === read && stored.tick === tick) {
    return stored.value;
  }
  const fresh = { read, tick, value: read() };
  setStored(fresh);

  return fresh.value;
}
