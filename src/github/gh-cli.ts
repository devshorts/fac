import type { Readable } from 'node:stream';

import type { ProcessLauncher } from '../process/process-launcher.js';

import { systemTimerScheduler, type TimerScheduler } from '../env/timer-scheduler.js';

export interface GhCliDeps {
  launcher: ProcessLauncher;
  /** Merged over the launcher's environment. */
  env?: Record<string, string>;
  /** Default systemTimerScheduler. */
  timers?: TimerScheduler;
}

export interface GhResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/** Runs the gh CLI and collects its output. */
export class GhCli {
  private readonly timers: TimerScheduler;

  constructor(private readonly deps: GhCliDeps) {
    this.timers = deps.timers ?? systemTimerScheduler;
  }

  /**
   * Rejects when gh cannot start. gh reads stdin (absent: nothing). After timeoutMs (absent: no limit) kills gh, which
   * gives a non-zero exitCode.
   */
  async run(args: string[], options: { cwd: string; stdin?: string; timeoutMs?: number }): Promise<GhResult> {
    const { cwd, stdin = '', timeoutMs } = options;
    const child = this.deps.launcher.spawn('gh', args, { cwd, env: this.deps.env ?? {} });
    // A gh that exits before it reads stdin closes the pipe; its exit code and stderr say why.
    child.stdin.on('error', () => undefined);
    child.stdin.end(stdin);

    const timeout = timeoutMs === undefined ? undefined : this.timers.schedule(timeoutMs, () => void child.kill());

    try {
      const [stdout, stderr, exitCode] = await Promise.all([
        readAll(child.stdout),
        readAll(child.stderr),
        child.exited,
      ]);

      return { exitCode, stdout, stderr };
    } finally {
      timeout?.cancel();
    }
  }
}

async function readAll(stream: Readable): Promise<string> {
  let text = '';

  for await (const chunk of stream) {
    text += String(chunk);
  }

  return text;
}
