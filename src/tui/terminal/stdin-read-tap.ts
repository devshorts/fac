type ChunkListener = (chunk: string) => void;

export interface ReadableWithRead {
  read(size?: number): unknown;
}

/** undefined when the read returned nothing. */
function chunkText(chunk: unknown): string | undefined {
  if (typeof chunk === 'string') {
    return chunk;
  }

  return Buffer.isBuffer(chunk) ? chunk.toString() : undefined;
}

/**
 * Sees every chunk Ink reads from stdin without consuming it. Ink drops complete mouse reports before
 * useInput, so the raw chunk is the only place they appear. A 'data' listener would also see them, but
 * Node resumes a stream in flowing mode when its last 'readable' listener goes away while a 'data'
 * listener remains, and Ink removes its listener while an editor or agent session owns the terminal.
 */
export class StdinReadTap {
  private static readonly taps = new WeakMap<object, StdinReadTap>();
  private readonly listeners = new Set<ChunkListener>();
  private readonly ownRead: PropertyDescriptor | undefined;

  private constructor(private readonly stdin: ReadableWithRead) {
    this.ownRead = Object.getOwnPropertyDescriptor(stdin, 'read');
    const original = stdin.read.bind(stdin);
    const listeners = this.listeners;

    stdin.read = (size?: number) => {
      const chunk = original(size);
      const text = chunkText(chunk);
      if (text !== undefined) {
        listeners.forEach(listener => {
          listener(text);
        });
      }

      return chunk;
    };
  }

  static subscribe(stdin: ReadableWithRead, listener: ChunkListener): () => void {
    const tap = StdinReadTap.taps.get(stdin) ?? new StdinReadTap(stdin);
    StdinReadTap.taps.set(stdin, tap);
    tap.listeners.add(listener);

    return () => {
      tap.remove(listener);
    };
  }

  private remove(listener: ChunkListener): void {
    this.listeners.delete(listener);
    if (this.listeners.size > 0) {
      return;
    }
    StdinReadTap.taps.delete(this.stdin);
    if (this.ownRead === undefined) {
      delete (this.stdin as Partial<ReadableWithRead>).read;
    } else {
      Object.defineProperty(this.stdin, 'read', this.ownRead);
    }
  }
}
