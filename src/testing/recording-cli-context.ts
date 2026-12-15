import fs from 'node:fs';

import type { CliContext, CliIo, InitOutcome } from '../cli/cli-context.js';
import type { FactoryAppApi, ResumeTarget } from '../engine/engine-contracts.js';
import type { UserConfigPaths } from '../paths/user-config-paths.js';
import { RecordingWebHost } from './recording-web-host.js';

/** A CliContext over a given app that records printed lines, interactive launches, exit codes and opened URLs, and reads real files. */
export class RecordingCliContext implements CliContext {
  readonly out: string[] = [];
  readonly err: string[] = [];
  readonly interactive: ResumeTarget[] = [];
  readonly exitCodes: number[] = [];
  readonly io: CliIo;
  private app: FactoryAppApi | undefined;
  private webHost: RecordingWebHost | undefined;

  /**
   * app may be a function, called on the first openApp, for an app that can only open after initRepo.
   * isTerminal defaults to false, like piped output; initRepo and userConfig throw unless given.
   */
  constructor(
    private readonly openFirst: FactoryAppApi | (() => FactoryAppApi),
    private readonly options: { isTerminal?: boolean; initRepo?: (force: boolean) => InitOutcome; userConfig?: UserConfigPaths } = {},
  ) {
    this.io = {
      out: (text) => this.out.push(text),
      err: (text) => this.err.push(text),
      isTerminal: options.isTerminal ?? false,
    };
  }

  get userConfig(): UserConfigPaths {
    if (this.options.userConfig === undefined) throw new Error('RecordingCliContext has no user config');
    return this.options.userConfig;
  }

  get web(): RecordingWebHost {
    this.webHost ??= new RecordingWebHost({ assetsDir: this.resolveApp().paths.factoryDir });
    return this.webHost;
  }

  openApp(): Promise<FactoryAppApi> {
    return Promise.resolve(this.resolveApp());
  }

  initRepo(force: boolean): InitOutcome {
    if (this.options.initRepo === undefined) throw new Error('RecordingCliContext does not init repos');
    return this.options.initRepo(force);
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

  private resolveApp(): FactoryAppApi {
    this.app ??= typeof this.openFirst === 'function' ? this.openFirst() : this.openFirst;
    return this.app;
  }
}
