import type { Readable } from 'node:stream';

import fs from 'node:fs';
import readline from 'node:readline';

import type { RuntimeEnv } from '../env/runtime-env.js';

const TAIL_LINES = 40;

export type StreamName = 'stderr' | 'stdout';

export interface ShellLogLine {
  stream: StreamName;
  text: string;
  /** When the line arrived. */
  at: Date;
}

/** Appends one line in the run-log format that `fac logs` reads. */
export function appendShellLogLine(logPath: string, line: ShellLogLine): void {
  const record = { stream: line.stream, text: line.text, at: line.at.toISOString() };
  fs.appendFileSync(logPath, `${JSON.stringify(record)}\n`);
}

/** Appends each output line to a JSONL log and keeps the last lines in memory. */
export class ShellOutputLog {
  private readonly lines: string[] = [];

  constructor(
    private readonly logPath: string,
    private readonly env: RuntimeEnv
  ) {}

  async follow(stream: Readable, name: StreamName): Promise<void> {
    for await (const text of readline.createInterface({ input: stream, crlfDelay: Infinity })) {
      this.record(name, text);
    }
  }

  tail(): string[] {
    return [...this.lines];
  }

  private record(stream: StreamName, text: string): void {
    appendShellLogLine(this.logPath, { stream, text, at: this.env.now() });
    this.lines.push(text);
    if (this.lines.length > TAIL_LINES) {
      this.lines.shift();
    }
  }
}
