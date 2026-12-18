import type { DriverStarter, StartMode } from '../engine/driver/detached-driver-starter.js';

/** Records driver and brief update starts instead of spawning processes; set failWith to make every start throw. */
export class RecordingDriverStarter implements DriverStarter {
  readonly briefUpdates: string[] = [];
  failWith: Error | undefined;
  /** The mode of each start, in the order of `started`. */
  readonly modes: StartMode[] = [];
  readonly started: string[] = [];

  start(taskId: string, mode: StartMode): void {
    this.record(this.started, taskId);
    this.modes.push(mode);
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
