import fs from 'node:fs';

import type { CliContext, CliIo, InitOutcome } from '../cli/cli-context.js';
import type { FactoryAppApi, ResumeTarget } from '../engine/engine-contracts.js';

/** A CliContext over a given app that records printed lines, interactive launches and exit codes, and reads real files. */
export class RecordingCliContext implements CliContext {
  readonly out: string[] = [];
  readonly err: string[] = [];
  readonly interactive: ResumeTarget[] = [];
  readonly exitCodes: number[] = [];
  readonly io: CliIo = {
    out: (text) => this.out.push(text),
    err: (text) => this.err.push(text),
  };

  constructor(private readonly app: FactoryAppApi) {}

  openApp(): Promise<FactoryAppApi> {
    return Promise.resolve(this.app);
  }

  initRepo(): InitOutcome {
    throw new Error('RecordingCliContext does not init repos');
  }

  launchTui(): Promise<void> {
    return Promise.reject(new Error('RecordingCliContext does not launch the TUI'));
  }

  runInteractive(target: ResumeTarget): number {
    this.interactive.push(target);
    return 0;
  }

  readFile(file: string): string {
    return fs.readFileSync(file, 'utf8');
  }

  writeFile(): string {
    throw new Error('RecordingCliContext does not write files');
  }

  sleep(): Promise<void> {
    return Promise.resolve();
  }

  exit(code: number): void {
    this.exitCodes.push(code);
  }
}
