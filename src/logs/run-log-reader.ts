import fs from 'node:fs';

export interface LogChunk {
  lines: string[];
  nextOffset: number;
}

const DEFAULT_TAIL_BYTES = 256 * 1024;
const FIRST_HEAD_BYTES = 64 * 1024;

/** Reads a JSONL run log incrementally (for following) or from the end (for tails). Missing files read as empty. */
export class RunLogReader {
  constructor(private readonly file: string) {}

  /** Up to count first complete lines that are not empty. */
  head(count: number): string[] {
    const size = this.size();

    for (let length = FIRST_HEAD_BYTES; ; length *= 2) {
      const complete = this.readRange(0, Math.min(length, size)).split('\n').slice(0, -1);
      const lines = complete.filter(line => line.length > 0);
      if (lines.length >= count || length >= size) {
        return lines.slice(0, count);
      }
    }
  }

  /** Complete lines written at or after byte offset; a trailing partial line waits for the next call. */
  readFrom(offset: number): LogChunk {
    const size = this.size();
    if (size <= offset) {
      return { lines: [], nextOffset: offset };
    }

    const text = this.readRange(offset, size - offset);
    const lastNewline = text.lastIndexOf('\n');
    if (lastNewline < 0) {
      return { lines: [], nextOffset: offset };
    }

    const complete = text.slice(0, lastNewline);

    return {
      lines: complete.split('\n').filter(line => line.length > 0),
      nextOffset: offset + Buffer.byteLength(complete) + 1,
    };
  }

  /** Up to count last non-empty lines, looking at no more than maxBytes from the end. */
  tail(count: number, maxBytes: number = DEFAULT_TAIL_BYTES): string[] {
    const size = this.size();
    const start = Math.max(0, size - maxBytes);
    const lines = this.readRange(start, size - start).split('\n');
    const whole = start > 0 ? lines.slice(1) : lines;

    return whole.filter(line => line.length > 0).slice(-count);
  }

  private readRange(start: number, length: number): string {
    if (length <= 0) {
      return '';
    }
    const buffer = Buffer.alloc(length);
    const fd = fs.openSync(this.file, 'r');
    try {
      const read = fs.readSync(fd, buffer, 0, length, start);

      return buffer.subarray(0, read).toString('utf8');
    } finally {
      fs.closeSync(fd);
    }
  }

  private size(): number {
    try {
      return fs.statSync(this.file).size;
    } catch {
      return 0;
    }
  }
}
