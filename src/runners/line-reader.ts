import type { Readable } from 'node:stream';

import { createInterface } from 'node:readline';

/** Calls onLine for each line of the stream; resolves when the stream ends. */
export async function readLines(stream: Readable, onLine: (line: string) => void): Promise<void> {
  const lines = createInterface({ input: stream, crlfDelay: Infinity });

  for await (const line of lines) {
    onLine(line);
  }
}
