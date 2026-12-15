import { randomUUID } from 'node:crypto';

/** Time and id source. Injected everywhere so tests are deterministic. */
export interface RuntimeEnv {
  now(): Date;
  uuid(): string;
}

export const systemEnv: RuntimeEnv = {
  now: () => new Date(),
  uuid: () => randomUUID(),
};
