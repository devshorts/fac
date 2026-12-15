import type { Readable } from 'node:stream';

import fs from 'node:fs';
import readline from 'node:readline';

const TAIL_LINES = 40;

export type StreamName = 'stderr' | 'stdout';

/** Appends one line in the run-log format that `fac logs` reads. */
export function appendShellLogLine(logPath: string, stream: StreamName, text: string): void {
  fs.appendFileSync(logPath, `${JSON.stringify({ stream, text })}\n`);
}

/** Appends each output line to a JSONL log and keeps the last lines in memory. */
export class ShellOutputLog {
  private readonly lines: string[] = [];

  constructor(private readonly logPath: string) {}

  async follow(stream: Readable, name: StreamName): Promise<void> {
    for await (const text of readline.createInterface({ input: stream, crlfDelay: Infinity })) {
      this.record(name, text);
    }
  }

  tail(): string[] {
    return [...this.lines];
  }

  private record(stream: StreamName, text: string): void {
    appendShellLogLine(this.logPath, stream, text);
    this.lines.push(text);
    if (this.lines.length > TAIL_LINES) {
      this.lines.shift();
    }
  }
}
