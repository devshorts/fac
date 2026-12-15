import type { CliContext, InitOutcome } from '../cli/cli-context.js';
import { writeFileUnder } from '../cli/file-writer.js';
import type { FactoryAppApi } from '../engine/engine-contracts.js';
import type { UserConfigPaths } from '../paths/user-config-paths.js';
import type { WebHost } from '../web/web-host.js';

/** A CliContext over a ready app that keeps everything written to stdout and stderr and writes real files under `cwd`. */
export class CapturingCliContext implements CliContext {
  readonly outLines: string[] = [];
  readonly errLines: string[] = [];
  /** Every code passed to exit(), in order; exit() returns instead of ending the process. */
  readonly exitCodes: number[] = [];
  readonly io = {
    out: (text: string): void => {
      this.outLines.push(text);
    },
    err: (text: string): void => {
      this.errLines.push(text);
    },
    isTerminal: false,
  };

  private readonly cwd: string;

  /** cwd defaults to the app's repo root. */
  constructor(
    private readonly app: FactoryAppApi,
    options: { cwd?: string } = {},
  ) {
    this.cwd = options.cwd ?? app.paths.repoRoot;
  }

  /** Everything printed to stdout, joined by newlines. */
  get output(): string {
    return this.outLines.join('\n');
  }

  /** The cells of each stdout line, split where formatTable pads its columns. */
  get tableRows(): string[][] {
    return this.output.split('\n').map((line) => line.split(/\s{2,}/));
  }

  openApp(): Promise<FactoryAppApi> {
    return Promise.resolve(this.app);
  }

  initRepo(): InitOutcome {
    throw new Error('CapturingCliContext: initRepo is not used');
  }

  launchTui(): Promise<void> {
    return Promise.reject(new Error('CapturingCliContext: launchTui is not used'));
  }

  runInteractive(): number {
    throw new Error('CapturingCliContext: runInteractive is not used');
  }

  readFile(): string {
    throw new Error('CapturingCliContext: readFile is not used');
  }

  writeFile(file: string, content: string): string {
    return writeFileUnder(this.cwd, file, content);
  }

  sleep(): Promise<void> {
    return Promise.resolve();
  }

  exit(code: number): void {
    this.exitCodes.push(code);
  }

  get userConfig(): UserConfigPaths {
    throw new Error('CapturingCliContext: userConfig is not used');
  }

  get web(): WebHost {
    throw new Error('CapturingCliContext: web is not used');
  }
}
