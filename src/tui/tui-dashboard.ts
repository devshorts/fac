import type { FactoryAppApi } from '../engine/engine-contracts.js';
import type { WatchOptions } from '../web/task-change-watcher.js';

import { type Dashboard, type DashboardHost, startOrReuseDashboard } from '../web/web-dashboard.js';
import { WebRecordFile } from '../web/web-record-file.js';

export interface TuiDashboardInput {
  app: FactoryAppApi;
  host: DashboardHost;
  /** app.config.workflow.tui.web */
  enabled: boolean;
  err: (line: string) => void;
  /** Default DEFAULT_WATCH; tests shorten it. */
  watch?: WatchOptions;
}

async function startDashboard(input: TuiDashboardInput): Promise<Dashboard | undefined> {
  if (!input.enabled) {
    return undefined;
  }
  try {
    return await startOrReuseDashboard({ app: input.app, host: input.host, port: 0, watch: input.watch });
  } catch (error) {
    input.err(`Web dashboard did not start: ${error instanceof Error ? error.message : String(error)}`);

    return undefined;
  }
}

/**
 * Runs the TUI with the web dashboard in this process: reuses a live recorded server or starts one, and closes the
 * started one when `run` settles. Without a started server the URL comes from the record on every poll.
 */
export async function withTuiDashboard<T>(
  input: TuiDashboardInput,
  run: (dashboardUrl: () => string | undefined) => Promise<T>
): Promise<T> {
  const dashboard = await startDashboard(input);
  if (dashboard?.kind !== 'started') {
    const records = new WebRecordFile(input.app.paths.webRecordFile, input.host.isPidAlive);

    return run(() => records.readLive()?.url);
  }

  try {
    return await run(() => dashboard.url);
  } finally {
    await dashboard.close();
  }
}
