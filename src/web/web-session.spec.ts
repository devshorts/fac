import net from 'node:net';
import { beforeEach, describe, expect, it } from 'vitest';

import type { RecordingWebHost, RecordingWebHostOptions } from '../testing/recording-web-host.js';
import type { WebRecordFile } from './web-record-file.js';

import { DashboardFixture, FAST_WATCH, OTHER_LIVE_RECORD } from '../testing/dashboard-fixture.js';
import { PortInUseError } from './web-server.js';
import { runWebSession } from './web-session.js';

const DASHBOARD_LINE = /^Dashboard: (http:\/\/127\.0\.0\.1:[1-9]\d*\/)$/;

describe('runWebSession', () => {
  let fixture: DashboardFixture;
  let out: string[];
  let err: string[];

  beforeEach(() => {
    fixture = DashboardFixture.create();
    out = [];
    err = [];
  });

  function host(options: Partial<RecordingWebHostOptions> = {}): RecordingWebHost {
    return fixture.host(options);
  }

  function records(): WebRecordFile {
    return fixture.records();
  }

  function start(webHost: RecordingWebHost, options: { port?: number; open?: boolean } = {}): Promise<void> {
    return runWebSession({
      app: fixture.app,
      host: webHost,
      out: line => out.push(line),
      err: line => err.push(line),
      port: options.port ?? 0,
      open: options.open ?? false,
      watch: FAST_WATCH,
    });
  }

  function printedUrl(): string {
    const url = DASHBOARD_LINE.exec(out[0] ?? '')?.[1];
    if (url === undefined) {
      throw new Error(`no dashboard line in ${JSON.stringify(out)}`);
    }

    return url;
  }

  it('prints an OS-assigned URL that answers, records it, and removes the record after stop', async () => {
    const webHost = host();
    const session = start(webHost);
    await webHost.waiting;

    const url = printedUrl();
    const response = await fetch(new URL('/api/tasks', url));
    expect(response.status).toBe(200);
    expect(records().readLive()).toEqual({ url, pid: webHost.pid, startedAt: '2026-01-01T00:00:00.000Z' });

    webHost.stop();
    await session;

    expect(fixture.recordExists()).toBe(false);
    await expect(fetch(url)).rejects.toThrow();
  });

  it('opens the URL by default', async () => {
    const webHost = host();
    const session = start(webHost, { open: true });
    await webHost.waiting;

    expect(webHost.opened).toEqual([printedUrl()]);

    webHost.stop();
    await session;
  });

  it('does not open the URL with open off', async () => {
    const webHost = host();
    const session = start(webHost, { open: false });
    await webHost.waiting;

    expect(webHost.opened).toEqual([]);

    webHost.stop();
    await session;
  });

  it('reuses a live server without binding, waiting or touching the record', async () => {
    const live = OTHER_LIVE_RECORD;
    records().write(live);
    const before = fixture.recordBytes();
    const webHost = host();

    await start(webHost, { open: true });

    expect(out).toEqual([`Dashboard already running: ${live.url}`]);
    expect(webHost.opened).toEqual([live.url]);
    expect(webHost.waits).toBe(0);
    expect(fixture.recordBytes()).toBe(before);
  });

  it('replaces a stale record whose pid is dead', async () => {
    records().write(OTHER_LIVE_RECORD);
    const webHost = host({ isPidAlive: pid => pid !== 4242 });
    const session = start(webHost);
    await webHost.waiting;

    expect(records().readLive()).toMatchObject({ url: printedUrl(), pid: webHost.pid });

    webHost.stop();
    await session;
  });

  it('keeps serving when the browser does not open', async () => {
    const webHost = host({ openFailure: 'xdg-open failed: exit 3' });
    const session = start(webHost, { open: true });
    await webHost.waiting;

    expect(err).toEqual(['Could not open a browser: xdg-open failed: exit 3']);
    expect((await fetch(new URL('/api/tasks', printedUrl()))).status).toBe(200);

    webHost.stop();
    await session;
    expect(fixture.recordExists()).toBe(false);
  });

  it('rejects a taken port and writes no record', async () => {
    const blocker = net.createServer();
    await new Promise<void>(resolve => blocker.listen(0, '127.0.0.1', resolve));
    const port = (blocker.address() as net.AddressInfo).port;

    try {
      const session = start(host(), { port });

      await expect(session).rejects.toThrow(PortInUseError);

      await expect(session).rejects.toThrow(
        `Port ${port} is already in use; choose another with --port <n> or omit --port.`
      );

      expect(fixture.recordExists()).toBe(false);
    } finally {
      await new Promise(resolve => blocker.close(resolve));
    }
  });
});
