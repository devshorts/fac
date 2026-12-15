import { PassThrough, Writable } from 'node:stream';
import type { GroupProcess, ProcessLauncher, SpawnOptions } from '../../process/process-launcher.js';

type LineHandler = (line: string) => void;

/** In-memory GroupProcess: tests write stdout lines and react to stdin lines. */
export class ScriptedProcess implements GroupProcess {
  readonly pid = 4242;
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly stdin: Writable;
  readonly stdinLines: string[] = [];
  readonly exited: Promise<number>;
  stdinEnded = false;
  killed = false;
  /** ms that group members outlive the leader after kill(); kill() resolves only once they are gone. */
  groupLingerMs = 0;
  groupGone = false;
  private resolveExit: (code: number) => void = () => undefined;
  private hasExited = false;
  private pendingInput = '';
  private readonly lineHandlers: LineHandler[] = [];
  private readonly endHandlers: Array<() => void> = [];

  constructor(
    readonly command: string,
    readonly args: readonly string[],
    readonly cwd: string,
  ) {
    this.exited = new Promise((resolve) => {
      this.resolveExit = resolve;
    });
    this.stdin = new Writable({
      write: (chunk: Buffer, _encoding, callback) => {
        this.receive(chunk.toString());
        callback();
      },
      final: (callback) => {
        this.stdinEnded = true;
        this.endHandlers.forEach((handler) => handler());
        callback();
      },
    });
  }

  onStdinLine(handler: LineHandler): void {
    this.lineHandlers.push(handler);
  }

  onStdinEnd(handler: () => void): void {
    this.endHandlers.push(handler);
  }

  emit(line: string): void {
    this.stdout.write(`${line}\n`);
  }

  exit(code: number): void {
    if (this.hasExited) return;
    this.hasExited = true;
    this.stdout.end();
    this.stderr.end();
    this.resolveExit(code);
  }

  async kill(): Promise<void> {
    this.killed = true;
    this.exit(143);
    await this.exited;
    if (this.groupLingerMs > 0) await new Promise((resolve) => setTimeout(resolve, this.groupLingerMs));
    this.groupGone = true;
  }

  private receive(text: string): void {
    const lines = (this.pendingInput + text).split('\n');
    this.pendingInput = lines.pop() ?? '';
    for (const line of lines) {
      this.stdinLines.push(line);
      this.lineHandlers.forEach((handler) => handler(line));
    }
  }
}

/** Runs a script against every spawned process; spawned processes are kept for assertions. */
export class ScriptedProcessLauncher implements ProcessLauncher {
  readonly spawned: ScriptedProcess[] = [];

  constructor(private readonly script: (child: ScriptedProcess, index: number) => void) {}

  spawn(command: string, args: string[], options: SpawnOptions): ScriptedProcess {
    const child = new ScriptedProcess(command, args, options.cwd);
    this.spawned.push(child);
    this.script(child, this.spawned.length - 1);
    return child;
  }

  async killAll(): Promise<void> {
    await Promise.all(this.spawned.map((child) => child.kill()));
  }
}
