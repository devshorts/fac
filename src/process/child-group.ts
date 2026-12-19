import type { ChildProcessWithoutNullStreams } from 'node:child_process';

import os from 'node:os';

import type { GroupProcess } from './process-launcher.js';

import { signalExitCode, terminateProcessGroup, waitForEmptyGroup } from './process-group.js';

/** A spawned process-group leader; signals go to the whole group via -pid. */
export class ChildGroup implements GroupProcess {
  readonly exited: Promise<number>;
  /** Resolves once the leader has exited and no live member of its process group remains. */
  readonly gone: Promise<void>;
  readonly stderr;
  readonly stdin;
  readonly stdout;

  constructor(
    child: ChildProcessWithoutNullStreams,
    readonly pid: number,
    private readonly killGraceMs: number
  ) {
    this.stdin = child.stdin;
    this.stdout = child.stdout;
    this.stderr = child.stderr;
    child.stdin.on('error', () => undefined);

    this.exited = new Promise(resolve => {
      child.once('exit', (code, signal) => {
        resolve(exitCodeOf(code, signal));
      });
    });

    this.gone = this.exited.then(() => waitForEmptyGroup(pid));
  }

  async kill(): Promise<void> {
    await terminateProcessGroup({
      pid: this.pid,
      signal: 'SIGTERM',
      graceMs: this.killGraceMs,
      exited: this.exited,
    });
  }
}

function exitCodeOf(code: number | null, signal: NodeJS.Signals | null): number {
  if (code !== null) {
    return code;
  }
  const signalNumber = signal === null ? 0 : os.constants.signals[signal];

  return signalExitCode(signalNumber);
}
