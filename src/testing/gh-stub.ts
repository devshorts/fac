import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const STUB_SCRIPT = `#!/bin/sh
printf '%s\\n' "$*" >> "$(dirname "$0")/calls.log"
case "$1 $2" in
  "pr view") exit 1 ;;
  "pr create") echo "https://example.invalid/pr/1" ;;
esac
exit 0
`;

/** An executable `gh` on a temp PATH dir that records each call's argv and answers `pr view` with "no PR". */
export class GhStub {
  private constructor(readonly binDir: string) {}

  static create(): GhStub {
    const binDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fac-gh-')));
    fs.writeFileSync(path.join(binDir, 'gh'), STUB_SCRIPT, { mode: 0o755 });
    return new GhStub(binDir);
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
