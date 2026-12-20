import type { IDisposable, Terminal as XtermTerminal } from '@xterm/headless';

import xterm from '@xterm/headless';

import type { Workflow } from '../../config/schema.js';
import type { PtyLauncher, PtyProcess, PtySize, PtySpawnOptions } from '../../process/pty-launcher.js';

import { errorMessage } from '../../engine/errors.js';
import { readScreen, type TerminalScreen } from './terminal-screen.js';

const { Terminal } = xterm;
const SCROLLBACK_LINES = 1000;
/** DECTCEM: CSI ? 25 h shows the cursor, CSI ? 25 l hides it. */
const CURSOR_MODE = 25;

export interface ControlCommand extends Pick<PtySpawnOptions, 'cwd' | 'env'> {
  readonly command: string;
  readonly args: readonly string[];
}

/** The control tab's command from `workflow.tui.control`, run in the repo root. */
export function controlCommand(
  settings: Workflow['tui']['control'],
  repoRoot: string,
  env: NodeJS.ProcessEnv
): ControlCommand {
  return { command: settings.command, args: settings.args, cwd: repoRoot, env };
}

export type ControlSessionState =
  | { readonly kind: 'running'; readonly pid: number }
  | { readonly kind: 'ended'; readonly exitCode: number }
  | { readonly kind: 'failed'; readonly message: string };

export interface ControlSessionDeps {
  readonly launcher: PtyLauncher;
  readonly command: ControlCommand;
  readonly size: PtySize;
}

/** A command in a pty whose output keeps feeding a headless terminal, whether or not anything draws it. */
export class ControlSession {
  /** 'ended' is set only after all output the process wrote has been parsed into the screen. */
  get state(): ControlSessionState {
    return this.current;
  }

  /** Bumps on every parsed write, resize, exit and restart. */
  get version(): number {
    return this.currentVersion;
  }

  private cached: { readonly version: number; readonly screen: TerminalScreen } | undefined;
  private child: PtyProcess | undefined;
  private current: ControlSessionState = { kind: 'failed', message: 'not started' };
  private currentVersion = 0;
  private readonly cursorHandlers: readonly IDisposable[];
  private cursorVisible = true;
  private disposed = false;
  private disposing: Promise<void> | undefined;
  /** Bumps on every spawn, so callbacks of an earlier process can tell they are stale. */
  private generation = 0;
  private readonly listeners = new Set<() => void>();
  /** Kills of earlier process groups started by restart(); each leaves the set when it settles. */
  private readonly pendingKills = new Set<Promise<void>>();
  private size: PtySize;
  private readonly terminal: XtermTerminal;
  private unsubscribeData: (() => void) | undefined;

  private constructor(private readonly deps: ControlSessionDeps) {
    this.size = deps.size;

    this.terminal = new Terminal({
      cols: deps.size.columns,
      rows: deps.size.rows,
      scrollback: SCROLLBACK_LINES,
      allowProposedApi: true,
    });

    this.cursorHandlers = [
      this.watchCursorMode({ final: 'h', visible: true }),
      this.watchCursorMode({ final: 'l', visible: false }),
    ];
  }

  /** Spawns at once; a spawn error yields state 'failed'. */
  static start(deps: ControlSessionDeps): ControlSession {
    const session = new ControlSession(deps);
    session.spawn();

    return session;
  }

  /** Idempotent. */
  dispose(): Promise<void> {
    this.disposing ??= this.shutdown();

    return this.disposing;
  }

  /** Synchronous, for signal-exit handlers. */
  hangUpNow(): void {
    this.child?.hangUp();
  }

  resize(size: PtySize): void {
    if (this.disposed || (size.columns === this.size.columns && size.rows === this.size.rows)) {
      return;
    }
    this.size = size;
    this.terminal.resize(size.columns, size.rows);

    if (this.current.kind === 'running') {
      this.child?.resize(size);
    }
    this.bump();
  }

  /** Resets the screen and spawns again; only from 'ended' or 'failed'. */
  restart(): void {
    if (this.disposed || this.current.kind === 'running') {
      return;
    }
    this.unsubscribeData?.();
    this.trackKill(this.child);
    this.terminal.reset();
    this.cursorVisible = true;
    this.spawn();
  }

  screen(): TerminalScreen {
    if (this.cached?.version !== this.currentVersion) {
      const screen = readScreen(this.terminal.buffer.active, this.size, this.cursorVisible);
      this.cached = { version: this.currentVersion, screen };
    }

    return this.cached.screen;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  }

  write(data: string): void {
    if (this.current.kind === 'running') {
      this.child?.write(data);
    }
  }

  private bump(): void {
    this.currentVersion += 1;

    for (const listener of this.listeners) {
      listener();
    }
  }

  private isCurrent(generation: number): boolean {
    return !this.disposed && generation === this.generation;
  }

  private parse({ generation, data, ended }: { generation: number; data: string; ended?: ControlSessionState }): void {
    if (!this.isCurrent(generation)) {
      return;
    }

    this.terminal.write(data, () => {
      if (!this.isCurrent(generation)) {
        return;
      }
      if (ended !== undefined) {
        this.current = ended;
      }
      this.bump();
    });
  }

  private async shutdown(): Promise<void> {
    this.disposed = true;
    this.unsubscribeData?.();
    this.listeners.clear();

    for (const handler of this.cursorHandlers) {
      handler.dispose();
    }
    await Promise.all([this.child?.kill(), ...this.pendingKills]);
    this.terminal.dispose();
  }

  private spawn(): void {
    this.generation += 1;
    const { generation } = this;
    const { command, args, cwd, env } = this.deps.command;

    try {
      const child = this.deps.launcher.spawn(command, args, { cwd, env, size: this.size });
      this.child = child;
      this.current = { kind: 'running', pid: child.pid };

      this.unsubscribeData = child.onData(data => {
        this.parse({ generation, data });
      });

      void child.exited.then(exitCode => {
        this.parse({ generation, data: '', ended: { kind: 'ended', exitCode } });
      });
    } catch (error) {
      this.child = undefined;
      this.unsubscribeData = undefined;
      this.current = { kind: 'failed', message: errorMessage(error) };
    }

    this.bump();
  }

  private trackKill(child: PtyProcess | undefined): void {
    if (child === undefined) {
      return;
    }

    const settle = (): void => {
      this.pendingKills.delete(kill);
    };

    const kill = child.kill().then(settle, settle);
    this.pendingKills.add(kill);
  }

  private watchCursorMode({ final, visible }: { final: 'h' | 'l'; visible: boolean }): IDisposable {
    return this.terminal.parser.registerCsiHandler({ prefix: '?', final }, params => {
      if (params.includes(CURSOR_MODE)) {
        this.cursorVisible = visible;
      }

      return false;
    });
  }
}
