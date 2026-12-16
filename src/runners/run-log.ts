import fs from 'node:fs';
import path from 'node:path';

/** Appends raw runner output lines to a run log file, creating parent folders on first use. */
export class RunLog {
  constructor(private readonly logPath: string) {
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
  }

  append(line: string): void {
    fs.appendFileSync(this.logPath, `${line}\n`);
  }

  /** Appends a fac-authored line; the log formatters show its text. */
  appendNote(text: string): void {
    this.append(JSON.stringify({ type: 'fac_note', text }));
  }
}
