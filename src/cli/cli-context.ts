import type { FactoryAppApi, ResumeTarget } from '../engine/engine-contracts.js';
import type { UserConfigPaths } from '../paths/user-config-paths.js';
import type { KeyBindingSet } from '../tui/key-binding-set.js';
import type { WebHost } from '../web/web-host.js';

export interface CliIo {
  out(text: string): void;
  err(text: string): void;
  /** stdout is a terminal, read once at the entry point; output may then carry color. */
  readonly isTerminal: boolean;
}

export interface InitOutcome {
  readonly repoRoot: string;
  readonly created: readonly string[];
  readonly skipped: readonly string[];
}

export interface TuiLaunch {
  /** Ids the queue started just before launch, shown on the first status line. */
  readonly startedFromQueue: readonly string[];
  /** The keys in effect. */
  readonly keyBindings: KeyBindingSet;
}

/** Everything the commands touch outside their own logic, injected so commands are testable. */
export interface CliContext {
  readonly io: CliIo;
  openApp(): Promise<FactoryAppApi>;
  initRepo(force: boolean): InitOutcome;
  launchTui(app: FactoryAppApi, launch: TuiLaunch): Promise<void>;
  /** The user's config files, outside any repo. */
  readonly userConfig: UserConfigPaths;
  /** Runs an interactive program attached to this terminal; returns its exit code. */
  runInteractive(target: ResumeTarget): number;
  readFile(file: string): string;
  /**
   * Resolves `file` against the cwd, creates parent dirs and writes UTF-8; returns the absolute path.
   * Throws FactoryError(`Could not write <file>: <reason>`) on any filesystem error.
   */
  writeFile(file: string, content: string): string;
  sleep(ms: number): Promise<void>;
  exit(code: number): void;
  /** The process `fac web` runs in. */
  readonly web: WebHost;
}
