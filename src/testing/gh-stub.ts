import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { PullRequestState } from '../github/pull-request-service.js';

export interface GhStubOptions {
  /** When set, `pr view` prints this number and exits 0; otherwise it exits 1 ("no PR"). */
  prNumber?: number;
  /** State `pr view --json number,state` reports for the PR; defaults to OPEN. */
  prState?: PullRequestState;
  /** When true, `pr close` prints an error and exits 1. */
  failPrClose?: boolean;
}

/** While this file sits next to the stub, `pr merge` exits 1. */
const MERGE_FAILS_FILE = 'merge-fails';

function stubScript(options: GhStubOptions): string {
  const prView =
    options.prNumber === undefined
      ? 'exit 1'
      : `case "$*" in *number,state*) echo "${options.prNumber} ${options.prState ?? 'OPEN'}" ;; *) echo ${options.prNumber} ;; esac`;
  const prClose = options.failPrClose === true ? 'echo "could not close" >&2; exit 1' : 'exit 0';
  return `#!/bin/sh
dir="$(dirname "$0")"
printf '%s\\n' "$*" >> "$dir/calls.log"
previous=''
for arg in "$@"; do
  if [ "$previous" = "--body-file" ]; then
    mkdir -p "$dir/bodies"
    cp "$arg" "$dir/bodies/$(ls "$dir/bodies" | wc -l | tr -d ' ').md"
  fi
  previous="$arg"
done
case "$1 $2" in
  "pr view") ${prView} ;;
  "pr create") echo "https://example.invalid/pr/1" ;;
  "pr merge") [ ! -e "$dir/${MERGE_FAILS_FILE}" ] || exit 1 ;;
  "pr close") ${prClose} ;;
esac
exit 0
`;
}

/**
 * An executable `gh` on a temp PATH dir that records each call's argv, keeps a copy of each --body-file, and
 * answers `pr view`/`pr close` per GhStubOptions.
 */
export class GhStub {
  private constructor(readonly binDir: string) {}

  static create(options: GhStubOptions = {}): GhStub {
    const binDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fac-gh-')));
    const stub = new GhStub(binDir);
    stub.update(options);
    return stub;
  }

  /** Rewrites the script so later calls answer per `options`; the call log is kept. */
  update(options: GhStubOptions): void {
    fs.writeFileSync(path.join(this.binDir, 'gh'), stubScript(options), { mode: 0o755 });
  }

  /** PATH with the stub's dir first, for spawning with the stub in place of gh. */
  path(): string {
    return `${this.binDir}${path.delimiter}${process.env['PATH'] ?? ''}`;
  }

  /** Makes every later `pr merge` exit 1. */
  failMerges(): void {
    fs.writeFileSync(path.join(this.binDir, MERGE_FAILS_FILE), '');
  }

  /** One entry per invocation: the args joined by a single space, e.g. "pr merge factory/T-001-a --squash". */
  calls(): string[] {
    const log = path.join(this.binDir, 'calls.log');
    if (!fs.existsSync(log)) {
      return [];
    }
    return fs.readFileSync(log, 'utf8').split('\n').filter((line) => line.length > 0);
  }

  /** The content of each --body-file passed to gh, in call order. */
  bodies(): string[] {
    const dir = path.join(this.binDir, 'bodies');
    if (!fs.existsSync(dir)) {
      return [];
    }
    const count = fs.readdirSync(dir).length;
    return Array.from({ length: count }, (_, index) => fs.readFileSync(path.join(dir, `${index}.md`), 'utf8'));
  }

  remove(): void {
    fs.rmSync(this.binDir, { recursive: true, force: true });
  }
}
