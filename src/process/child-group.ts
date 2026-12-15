import type { ChildProcessWithoutNullStreams } from 'node:child_process';

import os from 'node:os';

import type { GroupProcess } from './process-launcher.js';

/** macOS answers EPERM, not ESRCH, when every member of the group is an unreaped zombie. */
const GROUP_GONE_CODES = new Set(['ESRCH', 'EPERM']);
const GROUP_PROBE_MS = 50;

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

    this.gone = this.exited.then(() => this.waitForEmptyGroup());
  }

  /** Background members outlive the leader, so the group is signalled even after the leader exited. */
  async kill(): Promise<void> {
    if (!this.signalGroup('SIGTERM')) {
      await this.exited;

      return;
    }
    const escalation = setTimeout(() => this.signalGroup('SIGKILL'), this.killGraceMs);
    // The group probe timer is unref'd; hold the event loop open so the caller resumes after the group dies.
    const keepAlive = setInterval(() => undefined, GROUP_PROBE_MS);
    await this.gone;
    clearTimeout(escalation);
    clearInterval(keepAlive);
  }

  /** Returns false when the group has no live member. */
  private signalGroup(signal: 0 | NodeJS.Signals): boolean {
    try {
      process.kill(-this.pid, signal);

      return true;
    } catch (error) {
      if (!GROUP_GONE_CODES.has((error as NodeJS.ErrnoException).code ?? '')) {
        throw error;
      }

      return false;
    }
  }

  private async waitForEmptyGroup(): Promise<void> {
    while (this.signalGroup(0)) {
      await new Promise(resolve => setTimeout(resolve, GROUP_PROBE_MS).unref());
    }
  }
}

function exitCodeOf(code: number | null, signal: NodeJS.Signals | null): number {
  if (code !== null) {
    return code;
  }
  const signalNumber = signal === null ? 0 : (os.constants.signals[signal] ?? 0);

  return 128 + signalNumber;
}
