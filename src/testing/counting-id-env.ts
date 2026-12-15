import { type RuntimeEnv, systemEnv } from '../env/runtime-env.js';

/** Wall-clock time (file mtimes must be comparable) with predictable ids: id-1, id-2, ... */
export class CountingIdEnv implements RuntimeEnv {
  private issued = 0;

  now(): Date {
    return systemEnv.now();
  }

  uuid(): string {
    this.issued += 1;

    return `id-${this.issued}`;
  }
}
