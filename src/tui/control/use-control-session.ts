import { useCallback, useSyncExternalStore } from 'react';

import type { ControlSession } from './control-session.js';

/** Re-renders the caller on every session version bump. */
export function useControlSession(session: ControlSession): void {
  const subscribe = useCallback((listener: () => void) => session.subscribe(listener), [session]);
  useSyncExternalStore(subscribe, () => session.version);
}
