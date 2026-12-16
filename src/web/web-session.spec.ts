import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FactoryPaths } from '../paths/factory-paths.js';
import { FakeFactoryApp, taskView } from '../testing/fake-factory-app.js';
import { RecordingWebHost, type RecordingWebHostOptions } from '../testing/recording-web-host.js';
import { WebRecordFile } from './web-record-file.js';
import { PortInUseError } from './web-server.js';
import { runWebSession } from './web-session.js';

const FAST_WATCH = { coalesceMs: 50, pollMs: 60_000 };
const DASHBOARD_LINE = /^Dashboard: (http:\/\/127\.0\.0\.1:[1-9]\d*\/)$/;

describe('runWebSession', () => {
  let root: string;
  let app: FakeFactoryApp;
  let out: string[];
  let err: string[];

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-web-session-'));
    app = new FakeFactoryApp(new FactoryPaths(root), [taskView('T-001', { status: 'ready' })]);
    fs.mkdirSync(app.paths.tasksDir, { recursive: true });
    out = [];
    err = [];
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  function host(options: Partial<RecordingWebHostOptions> = {}): RecordingWebHost {
    return new RecordingWebHost({ assetsDir: root, ...options });
  }

  function start(webHost: RecordingWebHost, options: { port?: number; open?: boolean } = {}): Promise<void> {
    return runWebSession({
      app,
      host: webHost,
      out: line => out.push(line),
      err: line => err.push(line),
      port: options.port ?? 0,
      open: options.open ?? false,
      watch: FAST_WATCH,
    });
  }

  function records(isPidAlive: (pid: number) => boolean = () => true): WebRecordFile {
    return new WebRecordFile(app.paths.webRecordFile, isPidAlive);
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

    expect(fs.existsSync(app.paths.webRecordFile)).toBe(false);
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
    const live = { url: 'http://127.0.0.1:45678/', pid: 4242, startedAt: '2025-12-31T00:00:00.000Z' };
    records().write(live);
    const before = fs.readFileSync(app.paths.webRecordFile, 'utf8');
    const webHost = host();

    await start(webHost, { open: true });

    expect(out).toEqual([`Dashboard already running: ${live.url}`]);
    expect(webHost.opened).toEqual([live.url]);
    expect(webHost.waits).toBe(0);
    expect(fs.readFileSync(app.paths.webRecordFile, 'utf8')).toBe(before);
  });

  it('replaces a stale record whose pid is dead', async () => {
    records().write({ url: 'http://127.0.0.1:45678/', pid: 4242, startedAt: '2025-12-31T00:00:00.000Z' });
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
    expect(fs.existsSync(app.paths.webRecordFile)).toBe(false);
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

      expect(fs.existsSync(app.paths.webRecordFile)).toBe(false);
    } finally {
      await new Promise(resolve => blocker.close(resolve));
    }
  });
});
