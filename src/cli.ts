#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { isatty } from 'node:tty';
import { fileURLToPath } from 'node:url';

import type { CliContext, CliIo } from './cli/cli-context.js';
import type { FactoryAppApi, ResumeTarget } from './engine/engine-contracts.js';
import type { PtySize } from './process/pty-launcher.js';
import type { WebHost } from './web/web-host.js';

import { writeFileUnder } from './cli/output/file-writer.js';
import { buildProgram } from './cli/program.js';
import { initFactory } from './config/init.js';
import { lowEffortWarnings } from './config/stages/low-effort.js';
import { FactoryApp } from './engine/app/factory-app.js';
import { FactoryError } from './engine/errors.js';
import { cliEnvironment } from './env/process.environment.js';
import { systemEnv } from './env/runtime-env.js';
import { systemTimerScheduler } from './env/timer-scheduler.js';
import { CliGitService } from './git/cli-git-service.js';
import { runTeedGit } from './git/teed-git-command.js';
import { FactoryPaths } from './paths/factory-paths.js';
import { UserConfigPaths } from './paths/user-config-paths.js';
import { runAttachedShell } from './process/attached-shell.js';
import { ClosableOutput } from './process/closable-output.js';
import { type LinkOpener, systemLinkOpener } from './process/link-opener.js';
import { NodePtyLauncher } from './process/node-pty-launcher.js';
import { onStopSignal } from './process/stop-signals.js';
import { probePid } from './tasks/pid-lock-file.js';
import { LinearTicketSource } from './tickets/linear-ticket-source.js';
import { controlCommand } from './tui/control/control-session.js';
import { launchTui } from './tui/launch-tui.js';
import { webUiDir } from './web/web-server.js';

const DEFAULT_WINDOW_COLUMNS = 80;
const DEFAULT_WINDOW_ROWS = 24;

const stdout = new ClosableOutput(process.stdout);

const io: CliIo = {
  out: text => {
    stdout.write(`${text}\n`);
  },
  err: text => process.stderr.write(`${text}\n`),
  isOutClosed: () => stdout.isClosed,
  isTerminal: isatty(process.stdout.fd),
};

function runInteractive(target: ResumeTarget): number {
  const [command, ...args] = target.argv;
  if (command === undefined) {
    throw new FactoryError('Nothing to run for this session.');
  }
  const result = spawnSync(command, args, { cwd: target.cwd, stdio: 'inherit' });
  if (result.error !== undefined) {
    throw new FactoryError(`Could not start ${command}: ${result.error.message}`);
  }

  return result.status ?? 1;
}

function readFile(file: string): string {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    throw new FactoryError(`Could not read ${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** The terminal window in cells, or 80x24 when stdout is not a terminal. */
function stdoutWindowSize(): PtySize {
  return process.stdout.isTTY
    ? { columns: process.stdout.columns, rows: process.stdout.rows }
    : { columns: DEFAULT_WINDOW_COLUMNS, rows: DEFAULT_WINDOW_ROWS };
}

/** Resolves on the first SIGINT or SIGTERM; the handlers replace Node's default exit so cleanup can run. */
function untilStopped(): Promise<void> {
  return new Promise(resolve => onStopSignal(resolve));
}

function webHost(opener: LinkOpener): WebHost {
  return {
    pid: process.pid,
    assetsDir: webUiDir(),
    env: systemEnv,
    isPidAlive: probePid,
    openUrl: url => {
      opener.open(url);
    },
    untilStopped,
  };
}

/** Opens the app and prints the warnings of its config to stderr, so that stdout stays readable by scripts. */
function openFactoryApp(...args: Parameters<typeof FactoryApp.open>): FactoryAppApi {
  const app = FactoryApp.open(...args);

  for (const warning of lowEffortWarnings(app.config.personas)) {
    io.err(warning);
  }

  return app;
}

function createContext(cwd: string): CliContext {
  let app: Promise<FactoryAppApi> | undefined;
  const cliArgv = [process.execPath, fileURLToPath(import.meta.url)];
  const { childEnvironment, editor, linearApiKey, xdgConfigHome } = cliEnvironment();
  const linkOpener = systemLinkOpener(process.platform, childEnvironment);
  const home = os.homedir();
  const userConfig = UserConfigPaths.resolve({ xdgConfigHome, home });
  const web = webHost(linkOpener);

  return {
    io,
    cwd,
    openApp: () => {
      app ??= Promise.resolve(openFactoryApp(cwd, { cliArgv, environment: childEnvironment }));

      return app;
    },
    initRepo: force => {
      const repoRoot = new CliGitService(childEnvironment).mainRepoRoot(cwd);

      return { repoRoot, ...initFactory(new FactoryPaths(repoRoot), { force }) };
    },
    linearTickets: new LinearTicketSource({ apiKey: linearApiKey }),
    userConfig,
    launchTui: (opened, launch) =>
      launchTui(opened, {
        editor,
        linkOpener,
        ...launch,
        web,
        userConfig,
        home,
        control: {
          launcher: new NodePtyLauncher(),
          command: controlCommand(opened.config.workflow.tui.control, opened.paths.repoRoot, childEnvironment),
          windowSize: stdoutWindowSize(),
        },
      }),
    runInteractive,
    // LANGUAGE keeps git's messages in English for classifyGitFailure; LC_ALL would also change what hooks see.
    runGit: args =>
      runTeedGit(args, {
        cwd,
        env: { ...childEnvironment, LANGUAGE: 'en' },
        stdout: process.stdout,
        stderr: process.stderr,
      }),
    runShell: (command, options) =>
      runAttachedShell(command, { cwd: options.cwd, env: { ...childEnvironment, ...options.env }, stdio: 'inherit' }),
    readFile,
    writeFile: (file, content) => writeFileUnder(cwd, file, content),
    timers: systemTimerScheduler,
    exit: code => process.exit(code),
    web,
  };
}

async function main(): Promise<void> {
  try {
    await buildProgram(createContext(process.cwd())).parseAsync(process.argv);
  } catch (error) {
    if (error instanceof FactoryError) {
      io.err(error.message);
      process.exit(1);
    }
    throw error;
  }
}

await main();
