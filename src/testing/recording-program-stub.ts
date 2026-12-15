import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { processEnvironment } from '../env/process.environment.js';

const CALL_LOG = 'calls.log';

/** The script line that records a call: its args joined by a single space. */
export const RECORD_CALL = `printf '%s\\n' "$*" >> "$(dirname "$0")/${CALL_LOG}"`;

/** An executable in its own temp dir that stands in for a program. Its script runs RECORD_CALL for calls() to read. */
export abstract class RecordingProgramStub {
  readonly binDir: string;

  /** Absolute path of the stub program. */
  get program(): string {
    return path.join(this.binDir, this.name);
  }

  protected constructor(private readonly name: string) {
    this.binDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `fac-${name}-`)));
  }

  /** One entry per recorded call: the args joined by a single space. */
  calls(): string[] {
    const log = path.join(this.binDir, CALL_LOG);
    if (!fs.existsSync(log)) {
      return [];
    }

    return fs
      .readFileSync(log, 'utf8')
      .split('\n')
      .filter(line => line !== '');
  }

  /** PATH with the stub's dir first, for spawning with the stub in place of the real program. */
  path(): string {
    return `${this.binDir}${path.delimiter}${processEnvironment().PATH ?? ''}`;
  }

  remove(): void {
    fs.rmSync(this.binDir, { recursive: true, force: true });
  }

  protected writeScript(script: string): void {
    fs.writeFileSync(this.program, script, { mode: 0o755 });
  }
}
