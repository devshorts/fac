import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

import { onStopSignal } from '../process/stop-signals.js';
import { DashboardFixture, FAST_WATCH, OTHER_LIVE_RECORD } from '../testing/dashboard-fixture.js';
import { withTuiDashboard } from './tui-dashboard.js';

interface Run {
  fixture: DashboardFixture;
  enabled?: boolean;
  err?: string[];
}

function dashboardFor<T>(run: Run, body: (dashboardUrl: () => string | undefined) => Promise<T>): Promise<T> {
  return withTuiDashboard(
    {
      app: run.fixture.app,
      host: run.fixture.host(),
      enabled: run.enabled ?? true,
      err: line => run.err?.push(line),
      watch: FAST_WATCH,
    },
    body
  );
}

function urlOf(dashboardUrl: () => string | undefined): string {
  const url = dashboardUrl();
  if (url === undefined) {
    throw new Error('no dashboard URL');
  }

  return url;
}

describe('withTuiDashboard', () => {
  it('starts a server, records it and serves its URL without opening a browser', async () => {
    const fixture = DashboardFixture.create();
    const host = fixture.host();

    const seen = await withTuiDashboard(
      { app: fixture.app, host, enabled: true, err: () => undefined, watch: FAST_WATCH },
      async dashboardUrl => {
        const url = urlOf(dashboardUrl);

        return { url, record: fixture.records().readLive(), status: (await fetch(new URL('/api/tasks', url))).status };
      }
    );

    expect(seen.record).toMatchObject({ url: seen.url, pid: host.pid });
    expect(seen.status).toBe(200);
    expect(host.opened).toEqual([]);
  });

  it('closes the server and removes its record when the TUI quits', async () => {
    const fixture = DashboardFixture.create();

    const url = await dashboardFor({ fixture }, dashboardUrl => Promise.resolve(urlOf(dashboardUrl)));

    expect(fixture.recordExists()).toBe(false);
    await expect(fetch(url)).rejects.toThrow();
  });

  it('cleans up when the TUI throws', async () => {
    const fixture = DashboardFixture.create();
    let url = '';

    const session = dashboardFor({ fixture }, dashboardUrl => {
      url = urlOf(dashboardUrl);

      return Promise.reject(new Error('boom'));
    });

    await expect(session).rejects.toThrow('boom');
    expect(fixture.recordExists()).toBe(false);
    await expect(fetch(url)).rejects.toThrow();
  });

  it.each(['SIGINT', 'SIGTERM'] as const)('cleans up when the process gets %s', async signal => {
    const fixture = DashboardFixture.create();
    const signals = new EventEmitter();
    let url = '';

    const session = dashboardFor({ fixture }, dashboardUrl => {
      url = urlOf(dashboardUrl);

      return new Promise<void>(resolve => onStopSignal(resolve, signals));
    });

    await expect.poll(() => url).not.toBe('');
    signals.emit(signal);
    await session;

    expect(fixture.recordExists()).toBe(false);
    await expect(fetch(url)).rejects.toThrow();
  });

  it('reuses a live record from another process and leaves it in place', async () => {
    const fixture = DashboardFixture.create();
    fixture.records().write(OTHER_LIVE_RECORD);
    const before = fixture.recordBytes();

    const url = await dashboardFor({ fixture }, dashboardUrl => Promise.resolve(dashboardUrl()));

    expect(url).toBe(OTHER_LIVE_RECORD.url);
    expect(fixture.recordBytes()).toBe(before);
  });

  it('starts nothing with tui.web off and shows only a live record', async () => {
    const fixture = DashboardFixture.create();

    const seen = await dashboardFor({ fixture, enabled: false }, dashboardUrl => {
      const withoutRecord = { url: dashboardUrl(), recorded: fixture.recordExists() };
      fixture.records().write(OTHER_LIVE_RECORD);

      return Promise.resolve({ withoutRecord, withRecord: dashboardUrl() });
    });

    expect(seen).toEqual({
      withoutRecord: { url: undefined, recorded: false },
      withRecord: OTHER_LIVE_RECORD.url,
    });
  });

  it('reports a failed start and runs without a server', async () => {
    const fixture = DashboardFixture.create();
    fs.rmSync(fixture.app.paths.factoryDir, { recursive: true, force: true });
    const err: string[] = [];

    const url = await dashboardFor({ fixture, err }, dashboardUrl => Promise.resolve(dashboardUrl()));

    expect(url).toBeUndefined();
    expect(err).toEqual([expect.stringMatching(/^Web dashboard did not start: .+/)]);
  });
});
