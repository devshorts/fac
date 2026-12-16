import { spawn } from 'node:child_process';

import type { GroupProcess, ProcessLauncher, SpawnOptions } from './process-launcher.js';

import { FactoryError } from '../engine/errors.js';
import { ChildGroup } from './child-group.js';

const DEFAULT_KILL_GRACE_MS = 5000;

export interface NodeProcessLauncherOptions {
  /** Every process gets it, with SpawnOptions.env merged over it. */
  environment: NodeJS.ProcessEnv;
  /** Delay between SIGTERM and SIGKILL. */
  killGraceMs?: number;
}

export class NodeProcessLauncher implements ProcessLauncher {
  private readonly environment: NodeJS.ProcessEnv;
  private readonly killGraceMs: number;
  private readonly live = new Set<ChildGroup>();

  constructor(options: NodeProcessLauncherOptions) {
    this.environment = options.environment;
    this.killGraceMs = options.killGraceMs ?? DEFAULT_KILL_GRACE_MS;
  }

  async killAll(): Promise<void> {
    await Promise.all([...this.live].map(group => group.kill()));
  }

  spawn(command: string, args: string[], options: SpawnOptions): GroupProcess {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: { ...this.environment, ...options.env },
      detached: true,
      stdio: 'pipe',
    });

    if (child.pid === undefined) {
      child.on('error', () => undefined);
      throw new FactoryError(`Could not start ${command} in ${options.cwd}`);
    }
    const group = new ChildGroup(child, child.pid, this.killGraceMs);
    this.track(group);

    return group;
  }

  /** Tracked until the whole group is gone, so background members that outlive the leader are still killed. */
  private track(group: ChildGroup): void {
    this.live.add(group);
    void group.gone.then(() => this.live.delete(group));
  }
}
