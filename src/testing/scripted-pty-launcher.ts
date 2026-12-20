import type { PtyLauncher, PtyProcess, PtySize } from '../process/pty-launcher.js';

/**
 * A pty the test drives by hand. Its data listeners stay attached after unsubscribe, the way a chunk already in
 * flight still arrives, so specs can check that a consumer ignores output from a process it moved past.
 */
export class ScriptedPty implements PtyProcess {
  readonly exited: Promise<number>;
  /** When set, kill() rejects with it. */
  killError: Error | undefined;
  size: PtySize | undefined;
  private readonly listeners: ((data: string) => void)[] = [];
  constructor(readonly pid: number) {
    this.exited = new Promise(resolve => {
      this.resolveExit = resolve;
    });
  }

  emit(data: string): void {
    for (const listener of this.listeners) {
      listener(data);
    }
  }

  exit(code: number): void {
    this.resolveExit(code);
  }

  hangUp(): void {
    this.exit(129);
  }

  kill(): Promise<void> {
    this.exit(129);

    return this.killError === undefined ? Promise.resolve() : Promise.reject(this.killError);
  }

  onData(listener: (data: string) => void): () => void {
    this.listeners.push(listener);

    return () => undefined;
  }

  resize(size: PtySize): void {
    this.size = size;
  }

  /** Echoes, like a terminal in cooked mode. */
  write(data: string): void {
    this.emit(data);
  }

  private resolveExit: (code: number) => void = () => undefined;
}

export class ScriptedPtyLauncher implements PtyLauncher {
  readonly spawned: ScriptedPty[] = [];

  child(index: number): ScriptedPty {
    const child = this.spawned[index];

    if (child === undefined) {
      throw new Error(`no spawn #${index}`);
    }

    return child;
  }

  spawn(): PtyProcess {
    const child = new ScriptedPty(1000 + this.spawned.length);
    this.spawned.push(child);

    return child;
  }
}
