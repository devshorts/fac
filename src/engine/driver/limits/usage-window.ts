import type { RunnerKind } from '../../../config/schema.js';
import type { FactoryPaths } from '../../../paths/factory-paths.js';
import type { RunChannel } from '../../../runners/runner.js';

import { type PollDeps, pollUntil } from '../../../env/poll-until.js';
import { writeFileAtomically } from '../../../files/atomic-write.js';
import { readTextOrEmpty } from '../../../files/read-text.js';
import { type PidProbe, probePid } from '../../../tasks/pid-lock-file.js';
import { StateLock } from '../../../tasks/state-lock.js';

function validReset(value: number): boolean {
  return Number.isSafeInteger(value) && Number.isFinite(new Date(value).getTime());
}

export class UsageWindow {
  private readonly file: string;
  private readonly lock: StateLock;

  constructor(
    private readonly deps: PollDeps & { paths: FactoryPaths; pid?: number; isPidAlive?: PidProbe },
    private readonly runner: RunnerKind
  ) {
    this.file = deps.paths.usageResetFile(runner);
    const { env } = this.deps;

    this.lock = new StateLock({
      path: `${this.file}.lock`,
      pid: deps.pid ?? process.pid,
      isPidAlive: deps.isPidAlive ?? probePid,
      uniqueSuffix: () => env.uuid(),
      now: () => env.now(),
    });
  }

  /** False when the reset time is invalid or has passed. */
  recordReset(resetMs: number): boolean {
    if (!validReset(resetMs) || resetMs <= this.deps.env.now().getTime()) {
      return false;
    }

    this.lock.run(() => {
      if (resetMs > this.read()) {
        writeFileAtomically(this.file, String(resetMs), this.deps.env);
      }
    });

    return true;
  }

  async wait(channel: Pick<RunChannel, 'control'>, report: (note: string) => void): Promise<boolean> {
    for (;;) {
      const resetMs = this.read();
      const remaining = resetMs - this.deps.env.now().getTime();
      if (remaining <= 0) {
        return true;
      }

      report(`${this.runner} usage limit reached. Retrying at ${new Date(resetMs).toISOString()}.`);

      const interrupted = await pollUntil(this.deps, {
        until: () => channel.control() !== 'continue',
        everyMs: 1000,
        timeoutMs: remaining,
      });

      if (interrupted) {
        return false;
      }
    }
  }

  private read(): number {
    const value = Number(readTextOrEmpty(this.file));

    return validReset(value) ? value : 0;
  }
}
