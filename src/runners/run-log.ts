import fs from 'node:fs';
import path from 'node:path';

import type { RuntimeEnv } from '../env/runtime-env.js';

import { stampLogLine } from './log-stamp.js';

/** Appends raw runner output lines to a run log file, creating parent folders on first use. */
export class RunLog {
  constructor(
    private readonly logPath: string,
    private readonly env: Pick<RuntimeEnv, 'now'>
  ) {
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
  }

  /** Stamps a JSON object line with the env clock (see stampLogLine); other lines are written as they are. */
  append(line: string): void {
    fs.appendFileSync(this.logPath, `${stampLogLine(line, this.env.now().getTime())}\n`);
  }

  /** Appends a fac-authored line; the log formatters show its text. */
  appendNote(text: string): void {
    this.append(JSON.stringify({ type: 'fac_note', text }));
  }
}
