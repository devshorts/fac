import { useInput, useStdin, type Key } from 'ink';
import { useEffect, useEffectEvent } from 'react';

import { mouseEventsIn, parseMouseInput, type MouseEvent } from './mouse-events.js';
import { StdinReadTap, type ReadableWithRead } from './stdin-read-tap.js';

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

/** The only useInput caller in src/tui. Mouse reports go to onMouse; everything else to onKey. */
export function useTerminalInput(handlers: TerminalInputHandlers, options: TerminalInputOptions): void {
  const { stdin } = useStdin();
  const mouseActive = (options.mouseActive ?? options.isActive) && handlers.onMouse !== undefined;
  const onChunk = useEffectEvent((chunk: string) => {
    mouseEventsIn(chunk).forEach((event) => handlers.onMouse?.(event));
  });

  useInput(
    (input, key) => {
      if (parseMouseInput(input) !== undefined) return;
      handlers.onKey(input, key);
    },
    { isActive: options.isActive },
  );

  useEffect(() => {
    if (!mouseActive) return undefined;
    return StdinReadTap.subscribe(stdin as unknown as ReadableWithRead, onChunk);
  }, [stdin, mouseActive]);
}
