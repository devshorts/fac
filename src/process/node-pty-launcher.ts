import type { IPty } from 'node-pty';

import pty from 'node-pty';
import path from 'node:path';

import type { PtyLauncher, PtyProcess, PtySize, PtySpawnOptions } from './pty-launcher.js';

import { FactoryError } from '../engine/errors.js';
import { findOnPath, isExecutableFile } from './executable-lookup.js';
import { signalExitCode, signalProcessGroup, terminateProcessGroup } from './process-group.js';

const DEFAULT_KILL_GRACE_MS = 2000;
const TERMINAL_NAME = 'xterm-256color';

export interface NodePtyLauncherOptions {
  /** ms between SIGHUP and SIGKILL in kill(). */
  readonly killGraceMs?: number;
}

export class NodePtyLauncher implements PtyLauncher {
  private readonly killGraceMs: number;

  constructor(options: NodePtyLauncherOptions = {}) {
    this.killGraceMs = options.killGraceMs ?? DEFAULT_KILL_GRACE_MS;
  }

  spawn(command: string, args: readonly string[], { cwd, env, size }: PtySpawnOptions): PtyProcess {
    if (process.platform === 'win32') {
      throw new FactoryError('the control session needs a Unix pty; Windows is not supported');
    }

    const child = pty.spawn(resolveCommand(command, { cwd, env }), [...args], {
      name: TERMINAL_NAME,
      cols: size.columns,
      rows: size.rows,
      cwd,
      env: { ...env, TERM: TERMINAL_NAME },
    });

    return new NodePtyProcess(child, this.killGraceMs);
  }
}

/** node-pty forks before it execs, so a missing command would surface only as exit 1 on Linux. */
function resolveCommand(command: string, { cwd, env }: Pick<PtySpawnOptions, 'cwd' | 'env'>): string {
  const resolved = command.includes('/')
    ? [path.resolve(cwd, command)].find(isExecutableFile)
    : findOnPath(command, env.PATH ?? '');

  if (resolved === undefined) {
    throw new FactoryError(`command not found: ${command}`);
  }

  return resolved;
}

/** node-pty's child calls setsid, so its pid is also its process group id. */
class NodePtyProcess implements PtyProcess {
  readonly exited: Promise<number>;
  get pid(): number {
    return this.child.pid;
  }

  private hasExited = false;

  private killing: Promise<void> | undefined;

  constructor(
    private readonly child: IPty,
    private readonly killGraceMs: number
  ) {
    this.exited = new Promise(resolve => {
      child.onExit(({ exitCode, signal }) => {
        this.hasExited = true;
        resolve(signal ? signalExitCode(signal) : exitCode);
      });
    });
  }

  hangUp(): void {
    signalProcessGroup(this.pid, 'SIGHUP');
  }

  kill(): Promise<void> {
    this.killing ??= terminateProcessGroup({
      pid: this.pid,
      signal: 'SIGHUP',
      graceMs: this.killGraceMs,
      exited: this.exited,
    });

    return this.killing;
  }

  onData(listener: (data: string) => void): () => void {
    const subscription = this.child.onData(listener);

    return () => {
      subscription.dispose();
    };
  }

  resize({ columns, rows }: PtySize): void {
    if (!this.hasExited) {
      this.child.resize(columns, rows);
    }
  }

  write(data: string): void {
    if (!this.hasExited) {
      this.child.write(data);
    }
  }
}
