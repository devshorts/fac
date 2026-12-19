import type { FactoryAppApi } from '../engine/engine-contracts.js';
import type { WebHost } from './web-host.js';

import { DEFAULT_WATCH, type WatchOptions } from './task-change-watcher.js';
import { WebRecordFile } from './web-record-file.js';
import { startWebServer } from './web-server.js';

export type DashboardHost = Pick<WebHost, 'pid' | 'env' | 'assetsDir' | 'isPidAlive'>;

export interface DashboardInput {
  app: FactoryAppApi;
  host: DashboardHost;
  /** 0 = OS-assigned. */
  port: number;
  /** Default DEFAULT_WATCH; tests shorten it. */
  watch?: WatchOptions;
}

export type Dashboard =
  | { readonly kind: 'reused'; readonly url: string }
  /** close() stops the server, then removes the record if it still names this pid; idempotent. */
  | { readonly kind: 'started'; readonly url: string; close(): Promise<void> };

/**
 * Reuses the live server recorded in .factory/web.json, or starts one and records it. Throws what startWebServer
 * throws; when the record write throws, the server is closed first.
 */
export async function startOrReuseDashboard(input: DashboardInput): Promise<Dashboard> {
  const { app, host } = input;
  const records = new WebRecordFile(app.paths.webRecordFile, host.isPidAlive);
  const live = records.readLive();
  if (live !== undefined) {
    return { kind: 'reused', url: live.url };
  }

  const server = await startWebServer({
    app,
    env: host.env,
    port: input.port,
    watch: input.watch ?? DEFAULT_WATCH,
    assetsDir: host.assetsDir,
  });

  const close = async (): Promise<void> => {
    await server.close();
    records.removeIf(host.pid);
  };

  try {
    records.write({ url: server.url, pid: host.pid, startedAt: host.env.now().toISOString() });
  } catch (error) {
    await close();
    throw error;
  }

  return { kind: 'started', url: server.url, close };
}
