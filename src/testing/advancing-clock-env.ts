import { CountingIdEnv } from './counting-id-env.js';

/** The system clock plus every advance so far; ids are id-1, id-2, ... */
export class AdvancingClockEnv extends CountingIdEnv {
  private advancedMs = 0;

  advance(ms: number): void {
    this.advancedMs += ms;
  }

  override now(): Date {
    return new Date(super.now().getTime() + this.advancedMs);
  }
}
