import { useInput, useStdin, type Key } from 'ink';
import { useEffect, useEffectEvent } from 'react';

import { mouseEventsIn, parseMouseInput, type MouseEvent } from './mouse-events.js';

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

type ChunkListener = (chunk: string) => void;

interface ReadableWithRead {
  read(size?: number): unknown;
}

/**
 * Sees every chunk Ink reads from stdin without consuming it. Ink drops complete mouse reports before
 * useInput, so the raw chunk is the only place they appear. A 'data' listener would also see them, but
 * Node resumes a stream in flowing mode when its last 'readable' listener goes away while a 'data'
 * listener remains, and Ink removes its listener while an editor or agent session owns the terminal.
 */
class StdinReadTap {
  private static readonly taps = new WeakMap<object, StdinReadTap>();
  private readonly listeners = new Set<ChunkListener>();
  private readonly ownRead: PropertyDescriptor | undefined;

  private constructor(private readonly stdin: ReadableWithRead) {
    this.ownRead = Object.getOwnPropertyDescriptor(stdin, 'read');
    const original = stdin.read.bind(stdin);
    const listeners = this.listeners;
    stdin.read = (size?: number) => {
      const chunk = original(size);
      if (chunk !== null && chunk !== undefined) listeners.forEach((listener) => listener(String(chunk)));
      return chunk;
    };
  }

  static subscribe(stdin: ReadableWithRead, listener: ChunkListener): () => void {
    const tap = StdinReadTap.taps.get(stdin) ?? new StdinReadTap(stdin);
    StdinReadTap.taps.set(stdin, tap);
    tap.listeners.add(listener);
    return () => tap.remove(listener);
  }

  private remove(listener: ChunkListener): void {
    this.listeners.delete(listener);
    if (this.listeners.size > 0) return;
    StdinReadTap.taps.delete(this.stdin);
    if (this.ownRead === undefined) {
      delete (this.stdin as Partial<ReadableWithRead>).read;
    } else {
      Object.defineProperty(this.stdin, 'read', this.ownRead);
    }
  }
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
