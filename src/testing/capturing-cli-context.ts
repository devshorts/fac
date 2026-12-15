import fs from 'node:fs';
import path from 'node:path';

import type { CliContext, InitOutcome } from '../cli/cli-context.js';
import type { FactoryAppApi } from '../engine/engine-contracts.js';

/** A CliContext over a ready app that keeps everything written to stdout and stderr and writes real files under `cwd`. */
export class CapturingCliContext implements CliContext {
  readonly outLines: string[] = [];
  readonly errLines: string[] = [];
  readonly io = {
    out: (text: string): void => {
      this.outLines.push(text);
    },
    err: (text: string): void => {
      this.errLines.push(text);
    },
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
    const absolute = path.resolve(this.cwd, file);
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, content, 'utf8');
    return absolute;
  }

  sleep(): Promise<void> {
    return Promise.resolve();
  }

  exit(): void {
    throw new Error('CapturingCliContext: exit is not used');
  }
}
