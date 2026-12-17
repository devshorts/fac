import fs from 'node:fs';
import { PassThrough } from 'node:stream';

import type { CliContext, CliIo, InitOutcome } from '../cli/cli-context.js';
import type { FactoryAppApi, ResumeTarget } from '../engine/engine-contracts.js';
import type { GitCommandResult } from '../git/teed-git-command.js';
import type { UserConfigPaths } from '../paths/user-config-paths.js';
import type { TicketSource } from '../tickets/ticket-source.js';

import { processEnvironment } from '../env/process.environment.js';
import { runTeedGit } from '../git/teed-git-command.js';
import { runAttachedShell } from '../process/attached-shell.js';
import { RecordingWebHost } from './recording-web-host.js';

/**
 * A CliContext over a given app that records printed lines, git runs, sleeps, interactive launches, exit codes and opened
 * URLs, and reads real files.
 */
export class RecordingCliContext implements CliContext {
  readonly err: string[] = [];
  readonly exitCodes: number[] = [];
  /** The args of each git command, in order. */
  readonly gitRuns: (readonly string[])[] = [];
  readonly interactive: ResumeTarget[] = [];
  readonly io: CliIo;
  readonly out: string[] = [];
  /** The ms of each sleep, which returns at once. */
  readonly sleeps: number[] = [];

  get cwd(): string {
    if (this.options.cwd === undefined) {
      throw new Error('RecordingCliContext has no cwd');
    }

    return this.options.cwd;
  }

  get linearTickets(): TicketSource {
    if (this.options.linearTickets === undefined) {
      throw new Error('RecordingCliContext has no Linear tickets');
    }

    return this.options.linearTickets;
  }

  get userConfig(): UserConfigPaths {
    if (this.options.userConfig === undefined) {
      throw new Error('RecordingCliContext has no user config');
    }

    return this.options.userConfig;
  }

  get web(): RecordingWebHost {
    this.webHost ??= new RecordingWebHost({ assetsDir: this.resolveApp().paths.factoryDir });

    return this.webHost;
  }

  private app: FactoryAppApi | undefined;

  private webHost: RecordingWebHost | undefined;

  /**
   * app may be a function, called on the first openApp, for an app that can only open after initRepo.
   * isTerminal defaults to false, like piped output; initRepo, userConfig, linearTickets and runGit throw
   * unless given; cwd is where runGit runs the real git and where fac was started.
   */
  constructor(
    private readonly openFirst: (() => FactoryAppApi) | FactoryAppApi,
    private readonly options: {
      isTerminal?: boolean;
      initRepo?: (force: boolean) => InitOutcome;
      userConfig?: UserConfigPaths;
      linearTickets?: TicketSource;
      cwd?: string;
    } = {}
  ) {
    this.io = {
      out: text => this.out.push(text),
      err: text => this.err.push(text),
      isTerminal: options.isTerminal ?? false,
    };
  }

  exit(code: number): void {
    this.exitCodes.push(code);
  }

  initRepo(force: boolean): InitOutcome {
    if (this.options.initRepo === undefined) {
      throw new Error('RecordingCliContext does not init repos');
    }

    return this.options.initRepo(force);
  }

  launchTui(): Promise<void> {
    return Promise.reject(new Error('RecordingCliContext does not launch the TUI'));
  }

  openApp(): Promise<FactoryAppApi> {
    return Promise.resolve(this.resolveApp());
  }

  readFile(file: string): string {
    return fs.readFileSync(file, 'utf8');
  }

  runGit(args: readonly string[]): Promise<GitCommandResult> {
    const { cwd } = this;
    this.gitRuns.push(args);

    return runTeedGit(args, {
      cwd,
      env: { ...processEnvironment(), LANGUAGE: 'en', no_proxy: '*' },
      stdout: new PassThrough().resume(),
      stderr: new PassThrough().resume(),
    });
  }

  runInteractive(target: ResumeTarget): number {
    this.interactive.push(target);

    return 0;
  }

  /** Really runs the command; its output is dropped. */
  runShell(command: string, options: { cwd: string; env: Record<string, string> }): Promise<number> {
    const env = { ...processEnvironment(), ...options.env };

    return runAttachedShell(command, { cwd: options.cwd, env, stdio: 'ignore' });
  }

  sleep(ms: number): Promise<void> {
    this.sleeps.push(ms);

    return Promise.resolve();
  }

  writeFile(): string {
    throw new Error('RecordingCliContext does not write files');
  }

  private resolveApp(): FactoryAppApi {
    this.app ??= typeof this.openFirst === 'function' ? this.openFirst() : this.openFirst;

    return this.app;
  }
}
