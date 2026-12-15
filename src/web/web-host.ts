import type { RuntimeEnv } from '../env/runtime-env.js';
import type { PidProbe } from '../tasks/driver-lock-file.js';

/** What `fac web` needs from the process it runs in, injected so the session is testable in-process. */
export interface WebHost {
  readonly pid: number;
  /** The built page; the CLI passes webUiDir(). */
  readonly assetsDir: string;
  /** Source of web.json's startedAt. */
  readonly env: RuntimeEnv;
  readonly isPidAlive: PidProbe;
  /** Opens the URL in the default browser; may throw. */
  openUrl(url: string): void;
  /** Resolves on the first SIGINT or SIGTERM. */
  untilStopped(): Promise<void>;
}
