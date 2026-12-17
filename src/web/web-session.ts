import type { FactoryAppApi } from '../engine/engine-contracts.js';
import type { WebHost } from './web-host.js';

import { DEFAULT_WATCH, type WatchOptions } from './task-change-watcher.js';
import { WebRecordFile } from './web-record-file.js';
import { startWebServer } from './web-server.js';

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
  const { app, host } = input;
  const records = new WebRecordFile(app.paths.webRecordFile, host.isPidAlive);
  const live = records.readLive();
  if (live !== undefined) {
    input.out(`Dashboard already running: ${live.url}`);
    openBrowser(input, live.url);

    return;
  }

  const server = await startWebServer({
    app,
    env: host.env,
    port: input.port,
    watch: input.watch ?? DEFAULT_WATCH,
    assetsDir: host.assetsDir,
  });

  try {
    records.write({ url: server.url, pid: host.pid, startedAt: host.env.now().toISOString() });
    input.out(`Dashboard: ${server.url}`);
    openBrowser(input, server.url);
    await host.untilStopped();
  } finally {
    await server.close();
    records.removeIf(host.pid);
  }
}
