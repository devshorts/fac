import fs from 'node:fs';

import type { CliContext, CliIo, InitOutcome } from '../cli/cli-context.js';
import type { FactoryAppApi } from '../engine/engine-contracts.js';

/** A CliContext over a given app that records printed lines and reads real files. */
export class RecordingCliContext implements CliContext {
  readonly out: string[] = [];
  readonly err: string[] = [];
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

  runInteractive(): number {
    throw new Error('RecordingCliContext does not run interactive programs');
  }

  readFile(file: string): string {
    return fs.readFileSync(file, 'utf8');
  }

  sleep(): Promise<void> {
    return Promise.resolve();
  }

  exit(code: number): void {
    throw new Error(`RecordingCliContext: exit(${code})`);
  }
}
