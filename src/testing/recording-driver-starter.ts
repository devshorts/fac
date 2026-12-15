import type { DriverStarter } from '../engine/detached-driver-starter.js';

/** Records driver starts instead of spawning processes; set failWith to make every start throw. */
export class RecordingDriverStarter implements DriverStarter {
  readonly started: string[] = [];
  failWith: Error | undefined;

  start(taskId: string): void {
    if (this.failWith !== undefined) throw this.failWith;
    this.started.push(taskId);
  }
}
