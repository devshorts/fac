import type { FactoryAppApi, ResumeTarget } from '../engine/engine-contracts.js';
import type { TimerScheduler } from '../env/timer-scheduler.js';
import type { GitCommandResult } from '../git/teed-git-command.js';
import type { UserConfigPaths } from '../paths/user-config-paths.js';
import type { TicketSource } from '../tickets/ticket-source.js';
import type { TuiLaunch } from '../tui/launch-tui.js';
import type { WebHost } from '../web/web-host.js';

export interface CliIo {
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
  /** The reader of stdout went away, as when fac is piped into `head`; later output is dropped. */
  readonly isOutClosed: () => boolean;
  /** stdout is a terminal, read once at the entry point; output may then carry color. */
  readonly isTerminal: boolean;
}

export interface InitOutcome {
  readonly repoRoot: string;
  readonly created: readonly string[];
  readonly skipped: readonly string[];
}

/** Everything the commands touch outside their own logic, injected so commands are testable. */
export interface CliContext {
  readonly io: CliIo;
  /** The directory fac was started in. */
  readonly cwd: string;
  openApp(): Promise<FactoryAppApi>;
  initRepo(force: boolean): InitOutcome;
  /** Where `fac --linear` reads tickets. */
  readonly linearTickets: TicketSource;
  launchTui(app: FactoryAppApi, launch: TuiLaunch): Promise<void>;
  /** The user's config files, outside any repo. */
  readonly userConfig: UserConfigPaths;
  /** Runs an interactive program attached to this terminal; returns its exit code. */
  runInteractive(target: ResumeTarget): number;
  /** Runs git in the cwd, showing its output as it comes. */
  runGit(args: readonly string[]): Promise<GitCommandResult>;
  /**
   * Runs `sh -c command` with this process's stdio and `env` added to its environment; resolves to the exit code, 1 when
   * a signal killed it.
   */
  runShell(command: string, options: { cwd: string; env: Record<string, string> }): Promise<number>;
  readFile(file: string): string;
  /**
   * Resolves `file` against the cwd, creates parent dirs and writes UTF-8; returns the absolute path.
   * Throws FactoryError(`Could not write <file>: <reason>`) on any filesystem error.
   */
  writeFile(file: string, content: string): string;
  readonly timers: TimerScheduler;
  exit(code: number): void;
  /** The process `fac web` runs in. */
  readonly web: WebHost;
}
