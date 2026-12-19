import fs from 'node:fs';
import path from 'node:path';

import type { RuntimeEnv } from '../env/runtime-env.js';
import type {
  GroupProcess,
  ProcessLauncher,
  ShellRunner,
  ShellRunRequest,
  ShellRunResult,
} from './process-launcher.js';

import { ShellOutputLog } from './shell-output-log.js';

const DEFAULT_POLL_MS = 500;
const DEFAULT_ORPHAN_GRACE_MS = 2000;

export interface LoggedShellRunnerOptions {
  /** How long background children may hold stdout/stderr open after the shell exits before the group is killed. */
  orphanGraceMs?: number;
}

export class LoggedShellRunner implements ShellRunner {
  private readonly orphanGraceMs: number;

  constructor(
    private readonly launcher: ProcessLauncher,
    private readonly env: RuntimeEnv,
    options: LoggedShellRunnerOptions = {}
  ) {
    this.orphanGraceMs = options.orphanGraceMs ?? DEFAULT_ORPHAN_GRACE_MS;
  }

  async run(request: ShellRunRequest): Promise<ShellRunResult> {
    fs.mkdirSync(path.dirname(request.logPath), { recursive: true });
    const child = this.launcher.spawn('sh', ['-c', request.command], { cwd: request.cwd, env: request.env });
    child.stdin.end();

    const log = new ShellOutputLog(request.logPath, this.env);
    const drained = Promise.all([log.follow(child.stdout, 'stdout'), log.follow(child.stderr, 'stderr')]);
    const stopWatch = watchForStop(child, request);
    const exitCode = await child.exited;
    await this.awaitDrainOrKill(child, drained);
    clearInterval(stopWatch.timer);

    return { exitCode, stopped: stopWatch.stopped(), tail: log.tail() };
  }

  /** Background children that inherited stdout keep the streams open past the shell's exit. */
  private async awaitDrainOrKill(child: GroupProcess, drained: Promise<unknown>): Promise<void> {
    let graceTimer: NodeJS.Timeout | undefined;

    const graceElapsed = new Promise<'grace'>(resolve => {
      graceTimer = setTimeout(() => {
        resolve('grace');
      }, this.orphanGraceMs);
    });

    const first = await Promise.race([drained.then(() => 'drained' as const), graceElapsed]);
    clearTimeout(graceTimer);
    if (first === 'grace') {
      await child.kill();
    }
    await drained;
  }
}

function watchForStop(child: GroupProcess, request: ShellRunRequest): { timer: NodeJS.Timeout; stopped(): boolean } {
  let stopped = false;

  const timer = setInterval(() => {
    if (!stopped && request.shouldStop()) {
      stopped = true;
      void child.kill();
    }
  }, request.pollMs ?? DEFAULT_POLL_MS);

  return { timer, stopped: () => stopped };
}
