import fs from 'node:fs';

import type { RuntimeEnv } from '../../env/runtime-env.js';
import type { FactoryPaths } from '../../paths/factory-paths.js';

export interface DriverLogDeps {
  paths: FactoryPaths;
  env: RuntimeEnv;
}

/** Appends timestamped lines to a task's driver.log. */
export class DriverLog {
  constructor(private readonly deps: DriverLogDeps) {}

  write(taskId: string, line: string): void {
    fs.appendFileSync(this.deps.paths.driverLogFile(taskId), `${this.deps.env.now().toISOString()} ${line}\n`);
  }
}
