import type { DriverStarter } from '../engine/detached-driver-starter.js';

/** Records driver starts instead of spawning processes. */
export class RecordingDriverStarter implements DriverStarter {
  readonly started: string[] = [];

  start(taskId: string): void {
    this.started.push(taskId);
  }
}
