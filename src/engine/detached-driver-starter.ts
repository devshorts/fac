import { spawn } from 'node:child_process';
import fs from 'node:fs';

import type { FactoryPaths } from '../paths/factory-paths.js';

import { FactoryError } from './errors.js';

/** Starts the processes that work on a task. */
export interface DriverStarter {
  /** Starts a driver. */
  start(taskId: string): void;
  /** Starts the process that runs the task's brief updates. */
  startBriefUpdate(taskId: string): void;
}

export interface DriverCommand {
  readonly driverArgv: readonly string[];
  readonly environment: NodeJS.ProcessEnv;
}

/** Spawns `<driverArgv> <command> <id>` detached from this process, output appended to the task's driver.log. */
export class DetachedDriverStarter implements DriverStarter {
  constructor(
    private readonly paths: FactoryPaths,
    private readonly driver: DriverCommand
  ) {}

  start(taskId: string): void {
    this.spawnDetached('drive', taskId);
  }

  startBriefUpdate(taskId: string): void {
    this.spawnDetached('update-brief', taskId);
  }

  private spawnDetached(subcommand: 'drive' | 'update-brief', taskId: string): void {
    const [command, ...args] = this.driver.driverArgv;
    if (command === undefined) {
      throw new FactoryError('Cannot start a driver: no driver command configured');
    }
    const log = fs.openSync(this.paths.driverLogFile(taskId), 'a');
    try {
      const child = spawn(command, [...args, subcommand, taskId], {
        cwd: this.paths.repoRoot,
        env: this.driver.environment,
        detached: true,
        stdio: ['ignore', log, log],
      });

      child.on('error', error => {
        fs.appendFileSync(this.paths.driverLogFile(taskId), `${error.message}\n`);
      });

      child.unref();
    } finally {
      fs.closeSync(log);
    }
  }
}
