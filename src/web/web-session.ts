import type { FactoryAppApi } from '../engine/engine-contracts.js';
import type { WatchOptions } from './task-change-watcher.js';
import type { WebHost } from './web-host.js';

import { startOrReuseDashboard } from './web-dashboard.js';

export interface WebSessionInput {
  app: FactoryAppApi;
  host: WebHost;
  out: (line: string) => void;
  err: (line: string) => void;
  /** 0 = OS-assigned. */
  port: number;
  open: boolean;
  /** Default DEFAULT_WATCH; tests shorten it. */
  watch?: WatchOptions;
}

function openBrowser(input: WebSessionInput, url: string): void {
  if (!input.open) {
    return;
  }
  try {
    input.host.openUrl(url);
  } catch (error) {
    input.err(`Could not open a browser: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * `fac web`: reuses the live server recorded in .factory/web.json, or starts one, records it, opens it, and
 * serves until the host's stop signal; the record is removed on the way out.
 */
export async function runWebSession(input: WebSessionInput): Promise<void> {
  const dashboard = await startOrReuseDashboard({
    app: input.app,
    host: input.host,
    port: input.port,
    watch: input.watch,
  });

  if (dashboard.kind === 'reused') {
    input.out(`Dashboard already running: ${dashboard.url}`);
    openBrowser(input, dashboard.url);

    return;
  }

  try {
    input.out(`Dashboard: ${dashboard.url}`);
    openBrowser(input, dashboard.url);
    await input.host.untilStopped();
  } finally {
    await dashboard.close();
  }
}
