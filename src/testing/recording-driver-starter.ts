import type { DriverStarter } from '../engine/detached-driver-starter.js';

/** Records driver and brief update starts instead of spawning processes; set failWith to make every start throw. */
export class RecordingDriverStarter implements DriverStarter {
  readonly briefUpdates: string[] = [];
  failWith: Error | undefined;
  readonly started: string[] = [];

  start(taskId: string): void {
    this.record(this.started, taskId);
  }

  startBriefUpdate(taskId: string): void {
    this.record(this.briefUpdates, taskId);
  }

  private record(starts: string[], taskId: string): void {
    if (this.failWith !== undefined) {
      throw this.failWith;
    }
    starts.push(taskId);
  }
}
