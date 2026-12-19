import { type Key, useInput, useStdin } from 'ink';
import { createContext, useContext, useEffect, useEffectEvent } from 'react';

import { type MouseEvent, mouseEventsIn, parseMouseInput } from './mouse-events.js';
import { StdinReadTap } from './stdin-read-tap.js';

export interface TerminalInputHandlers {
  readonly onKey: (input: string, key: Key) => void;
  /** Absent: mouse reports are dropped, never passed to onKey. */
  readonly onMouse?: (event: MouseEvent) => void;
}

export interface TerminalInputOptions {
  /** Keys reach onKey only while true. */
  readonly isActive: boolean;
  /** Mouse reports reach onMouse only while true; defaults to isActive. */
  readonly mouseActive?: boolean;
}

/** False turns off every useTerminalInput below it, whatever its options say; a hidden screen stays mounted. */
export const TerminalInputEnabledContext = createContext(true);

/** The only useInput caller in src/tui. Mouse reports go to onMouse; everything else to onKey. */
export function useTerminalInput(handlers: TerminalInputHandlers, options: TerminalInputOptions): void {
  const { stdin } = useStdin();
  const enabled = useContext(TerminalInputEnabledContext);
  const isActive = enabled && options.isActive;
  const mouseActive = enabled && (options.mouseActive ?? options.isActive) && handlers.onMouse !== undefined;

  const onChunk = useEffectEvent((chunk: string) => {
    mouseEventsIn(chunk).forEach(event => handlers.onMouse?.(event));
  });

  useInput(
    (input, key) => {
      if (parseMouseInput(input) !== undefined) {
        return;
      }
      handlers.onKey(input, key);
    },
    { isActive }
  );

  useEffect(() => {
    if (!mouseActive) {
      return undefined;
    }

    return StdinReadTap.subscribe(stdin, onChunk);
  }, [stdin, mouseActive]);
}
