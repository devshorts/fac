import { spawn } from 'node:child_process';
import fs from 'node:fs';

import type { FactoryPaths } from '../paths/factory-paths.js';

import { FactoryError } from './errors.js';

/** Starts a driver process for a task. */
export interface DriverStarter {
  start(taskId: string): void;
}

/** Spawns `<driverArgv> drive <id>` detached from this process, output appended to the task's driver.log. */
export class DetachedDriverStarter implements DriverStarter {
  constructor(
    private readonly paths: FactoryPaths,
    private readonly driverArgv: readonly string[]
  ) {}

  start(taskId: string): void {
    const [command, ...args] = this.driverArgv;
    if (command === undefined) {
      throw new FactoryError('Cannot start a driver: no driver command configured');
    }
    const log = fs.openSync(this.paths.driverLogFile(taskId), 'a');
    try {
      const child = spawn(command, [...args, 'drive', taskId], {
        cwd: this.paths.repoRoot,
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
