import type { RuntimeEnv } from '../env/runtime-env.js';

/** A clock the test sets explicitly before each step; ids are run-1, run-2, ... */
export class SettableClockEnv implements RuntimeEnv {
  private current: Date;
  private issued = 0;

  constructor(start: Date) {
    this.current = start;
  }

  now(): Date {
    return this.current;
  }

  setNow(date: Date): void {
    this.current = date;
  }

  uuid(): string {
    this.issued += 1;

    return `run-${this.issued}`;
  }
}
