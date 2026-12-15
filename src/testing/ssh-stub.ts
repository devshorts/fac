import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Runs the remote command on this machine, so an ssh:// origin serves a local bare repo. -G is git's option probe. */
const SCRIPT = `#!/bin/sh
for arg in "$@"; do
  [ "$arg" != "-G" ] || exit 0
  remote_command="$arg"
done
printf '%s\\n' "$*" >> "$(dirname "$0")/calls.log"
exec sh -c "$remote_command"
`;

/** An executable `ssh` in its own temp dir that records the args of each connection. */
export class SshStub {
  private constructor(readonly binDir: string) {}

  static create(): SshStub {
    const binDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fac-ssh-')));
    fs.writeFileSync(path.join(binDir, 'ssh'), SCRIPT, { mode: 0o755 });
    return new SshStub(binDir);
  }

  /** Absolute path of the stub program. */
  get program(): string {
    return path.join(this.binDir, 'ssh');
  }

  /** PATH with the stub's dir first, so that a plain `ssh` runs the stub. */
  path(): string {
    return `${this.binDir}${path.delimiter}${process.env['PATH'] ?? ''}`;
  }

  /** One entry per connection: the args joined by a single space. */
  calls(): string[] {
    const log = path.join(this.binDir, 'calls.log');
    if (!fs.existsSync(log)) return [];
    return fs.readFileSync(log, 'utf8').split('\n').filter((line) => line !== '');
  }

  remove(): void {
    fs.rmSync(this.binDir, { recursive: true, force: true });
  }
}
