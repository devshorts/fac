import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface GhStubOptions {
  /** When set, `pr view` prints this number and exits 0; otherwise it exits 1 ("no PR"). */
  prNumber?: number;
}

function stubScript(options: GhStubOptions): string {
  const prView = options.prNumber === undefined ? 'exit 1' : `echo ${options.prNumber}`;
  return `#!/bin/sh
printf '%s\\n' "$*" >> "$(dirname "$0")/calls.log"
case "$1 $2" in
  "pr view") ${prView} ;;
  "pr create") echo "https://example.invalid/pr/1" ;;
esac
exit 0
`;
}

/** An executable `gh` on a temp PATH dir that records each call's argv and answers `pr view` per GhStubOptions. */
export class GhStub {
  private constructor(readonly binDir: string) {}

  static create(options: GhStubOptions = {}): GhStub {
    const binDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fac-gh-')));
    fs.writeFileSync(path.join(binDir, 'gh'), stubScript(options), { mode: 0o755 });
    return new GhStub(binDir);
  }

  /** PATH with the stub's dir first, for spawning with the stub in place of gh. */
  path(): string {
    return `${this.binDir}${path.delimiter}${process.env['PATH'] ?? ''}`;
  }

  /** One entry per invocation: the args joined by a single space, e.g. "pr merge factory/T-001-a --squash". */
  calls(): string[] {
    const log = path.join(this.binDir, 'calls.log');
    if (!fs.existsSync(log)) {
      return [];
    }
    return fs.readFileSync(log, 'utf8').split('\n').filter((line) => line.length > 0);
  }

  remove(): void {
    fs.rmSync(this.binDir, { recursive: true, force: true });
  }
}
