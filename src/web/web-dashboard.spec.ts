import { describe, expect, it, onTestFinished } from 'vitest';

import type { RecordingWebHost } from '../testing/recording-web-host.js';

import { DashboardFixture, FAST_WATCH, OTHER_LIVE_RECORD } from '../testing/dashboard-fixture.js';
import { type Dashboard, startOrReuseDashboard } from './web-dashboard.js';

async function start(fixture: DashboardFixture, host: RecordingWebHost): Promise<Dashboard> {
  const dashboard = await startOrReuseDashboard({ app: fixture.app, host, port: 0, watch: FAST_WATCH });
  if (dashboard.kind === 'started') {
    onTestFinished(() => dashboard.close());
  }

  return dashboard;
}

describe('startOrReuseDashboard', () => {
  it('starts a server that answers and records it', async () => {
    const fixture = DashboardFixture.create();
    const host = fixture.host();

    const dashboard = await start(fixture, host);

    expect(dashboard.kind).toBe('started');
    expect((await fetch(new URL('/api/tasks', dashboard.url))).status).toBe(200);

    expect(fixture.records().readLive()).toEqual({
      url: dashboard.url,
      pid: host.pid,
      startedAt: '2026-01-01T00:00:00.000Z',
    });
  });

  it('closes the port and removes the record, and a second close does nothing', async () => {
    const fixture = DashboardFixture.create();
    const dashboard = await start(fixture, fixture.host());
    if (dashboard.kind !== 'started') {
      throw new Error('expected a started dashboard');
    }

    await dashboard.close();
    await dashboard.close();

    expect(fixture.recordExists()).toBe(false);
    await expect(fetch(dashboard.url)).rejects.toThrow();
  });

  it('reuses a live record and leaves it untouched', async () => {
    const fixture = DashboardFixture.create();
    fixture.records().write(OTHER_LIVE_RECORD);
    const before = fixture.recordBytes();

    const dashboard = await start(fixture, fixture.host());

    expect(dashboard).toEqual({ kind: 'reused', url: OTHER_LIVE_RECORD.url });
    expect(fixture.recordBytes()).toBe(before);
  });

  it('starts a new server when the recorded pid is dead', async () => {
    const fixture = DashboardFixture.create();
    fixture.records().write(OTHER_LIVE_RECORD);
    const host = fixture.host({ isPidAlive: pid => pid !== OTHER_LIVE_RECORD.pid });

    const dashboard = await start(fixture, host);

    expect(dashboard.kind).toBe('started');
    expect(fixture.records().readLive()).toMatchObject({ url: dashboard.url, pid: host.pid });
  });
});
