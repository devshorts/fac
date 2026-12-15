#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { CliContext, CliIo } from './cli/cli-context.js';
import { buildProgram } from './cli/program.js';
import { initFactory } from './config/init.js';
import type { FactoryAppApi, ResumeTarget } from './engine/engine-contracts.js';
import { FactoryError } from './engine/errors.js';
import { FactoryApp } from './engine/factory-app.js';
import { CliGitService } from './git/cli-git-service.js';
import { FactoryPaths } from './paths/factory-paths.js';
import { launchTui } from './tui/launch-tui.js';

const io: CliIo = {
  out: (text) => process.stdout.write(`${text}\n`),
  err: (text) => process.stderr.write(`${text}\n`),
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

function writeFileUnder(cwd: string, file: string, content: string): string {
  const absolute = path.resolve(cwd, file);
  try {
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, content, 'utf8');
  } catch (error) {
    throw new FactoryError(`Could not write ${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
  return absolute;
}

function createContext(cwd: string): CliContext {
  let app: Promise<FactoryAppApi> | undefined;
  const driverArgv = [process.execPath, fileURLToPath(import.meta.url)];

  return {
    io,
    openApp: () => {
      app ??= Promise.resolve(FactoryApp.open(cwd, { driverArgv }));
      return app;
    },
    initRepo: (force) => {
      const repoRoot = new CliGitService().mainRepoRoot(cwd);
      return { repoRoot, ...initFactory(new FactoryPaths(repoRoot), { force }) };
    },
    launchTui: (opened) => launchTui(opened, { editor: process.env.VISUAL ?? process.env.EDITOR ?? 'vi' }),
    runInteractive,
    readFile,
    writeFile: (file, content) => writeFileUnder(cwd, file, content),
    sleep: (ms) => delay(ms),
    exit: (code) => process.exit(code),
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
