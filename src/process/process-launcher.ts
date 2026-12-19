import type { Readable, Writable } from 'node:stream';

/** A child started in its own process group so the whole tree can be killed. */
export interface GroupProcess {
  readonly pid: number;
  readonly stdin: Writable;
  readonly stdout: Readable;
  readonly stderr: Readable;
  /** Exit code; 128 + signal number when killed by a signal. */
  readonly exited: Promise<number>;
  /** SIGTERM to the group, then SIGKILL after the grace period if any member is still alive. Resolves once the whole group is gone. */
  kill(): Promise<void>;
}

export interface SpawnOptions {
  cwd: string;
  /** Merged over the launcher's environment. */
  env?: Record<string, string>;
}

/** Implemented by NodeProcessLauncher. Tracks live groups so a driver can kill them on SIGTERM. */
export interface ProcessLauncher {
  spawn(command: string, args: string[], options: SpawnOptions): GroupProcess;
  killAll(): Promise<void>;
}

export interface ShellRunRequest {
  command: string;
  cwd: string;
  env: Record<string, string>;
  /** Absolute; each output line appended as {"stream":"stdout"|"stderr","text":"...","at":"<ISO-8601 UTC>"} JSONL. */
  logPath: string;
  /** Polled every pollMs; when true the process group is killed. */
  shouldStop: () => boolean;
  pollMs?: number;
}

export interface ShellRunResult {
  exitCode: number;
  stopped: boolean;
  /** Last 40 output lines, for failure context. */
  tail: string[];
}

/** Runs `sh -c command`. Implemented by LoggedShellRunner on top of ProcessLauncher. */
export interface ShellRunner {
  run(request: ShellRunRequest): Promise<ShellRunResult>;
}
