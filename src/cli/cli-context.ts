import type { FactoryAppApi, ResumeTarget } from '../engine/engine-contracts.js';

export interface CliIo {
  out(text: string): void;
  err(text: string): void;
}

export interface InitOutcome {
  readonly repoRoot: string;
  readonly created: readonly string[];
  readonly skipped: readonly string[];
}

/** Everything the commands touch outside their own logic, injected so commands are testable. */
export interface CliContext {
  readonly io: CliIo;
  openApp(): Promise<FactoryAppApi>;
  initRepo(force: boolean): InitOutcome;
  launchTui(app: FactoryAppApi): Promise<void>;
  /** Runs an interactive program attached to this terminal; returns its exit code. */
  runInteractive(target: ResumeTarget): number;
  readFile(file: string): string;
  sleep(ms: number): Promise<void>;
  exit(code: number): void;
}
