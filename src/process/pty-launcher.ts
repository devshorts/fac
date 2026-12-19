/** A terminal size in cells; both fields are at least 1. */
export interface PtySize {
  readonly columns: number;
  readonly rows: number;
}

export interface PtySpawnOptions {
  readonly cwd: string;
  /** Passed whole; TERM is set to xterm-256color. */
  readonly env: NodeJS.ProcessEnv;
  readonly size: PtySize;
}

/** A process group led by a child on its own pseudo-terminal. */
export interface PtyProcess {
  readonly pid: number;
  /** Raw bytes as UTF-8 text; ignored after exit. */
  write(data: string): void;
  /** Ignored after exit. */
  resize(size: PtySize): void;
  /** Returns the unsubscribe function. */
  onData(listener: (data: string) => void): () => void;
  /** Exit code; 128 + signal number when killed by a signal. */
  readonly exited: Promise<number>;
  /**
   * SIGHUP to the group, SIGKILL after the grace period; resolves once the group is empty. Repeat calls return the
   * same promise, and an earlier hangUp() is fine.
   */
  kill(): Promise<void>;
  /** Synchronous SIGHUP to the group, for signal-exit handlers. */
  hangUp(): void;
}

export interface PtyLauncher {
  /**
   * Throws FactoryError when the platform has no pty support or the command is not found on PATH or not executable;
   * other spawn errors propagate.
   */
  spawn(command: string, args: readonly string[], options: PtySpawnOptions): PtyProcess;
}
