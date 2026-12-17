import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';

import type { ApiError, DashboardResponse, TaskDetailResponse } from './web-api-contracts.js';

import { buildProgram } from '../cli/program.js';
import { FactoryPaths } from '../paths/factory-paths.js';
import { CapturingCliContext } from '../testing/capturing-cli-context.js';
import { FakeFactoryApp, taskView } from '../testing/fake-factory-app.js';
import { GateFixture, STORE_QUESTION } from '../testing/gate-fixture.js';
import { SettableClockEnv } from '../testing/settable-clock-env.js';
import { WebFixture } from '../testing/web-fixture.js';
import { EventStreamReader, rawRequest } from '../testing/web-test-client.js';
import { RunLogCaches } from './run-log-caches.js';
import { buildTaskRow, readTaskRowSource } from './task-row.js';
import { PortInUseError, type RunningWebServer, startWebServer } from './web-server.js';

const FAST_WATCH = { coalesceMs: 50, pollMs: 60_000 };
/** The rescan sees a change made before the file watcher is ready. */
const FAST_POLL = { coalesceMs: 50, pollMs: 50 };
const INDEX_HTML = '<!doctype html><title>fac</title><script type="module" src="/assets/app.js"></script>';

/** The body each path the tests fetch answers with. */
interface ResponseBodies {
  '/api/dashboard': DashboardResponse;
  '/api/nothing': ApiError;
  '/api/tasks': unknown;
  '/api/tasks/T-001': TaskDetailResponse;
  '/api/tasks/T-004': TaskDetailResponse;
  '/api/tasks/T-999': ApiError;
}

function fixedClock(): SettableClockEnv {
  return new SettableClockEnv(new Date('2026-01-01T00:00:00.000Z'));
}

function makeAssetsDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-web-ui-'));
  fs.mkdirSync(path.join(dir, 'assets'));
  fs.writeFileSync(path.join(dir, 'index.html'), INDEX_HTML);
  fs.writeFileSync(path.join(dir, 'assets', 'app.js'), 'console.log(1);\n');

  return dir;
}

/** Path and size+mtime of every file under dir. */
function snapshot(dir: string): Record<string, string> {
  const entries = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile());

  return Object.fromEntries(
    entries.map(entry => {
      const file = path.join(entry.parentPath, entry.name);
      const stat = fs.statSync(file);

      return [file, `${stat.size}:${stat.mtimeMs}`];
    })
  );
}

function firstExternalIpv4(): string | undefined {
  return Object.values(os.networkInterfaces())
    .flatMap(addresses => addresses ?? [])
    .find(address => address.family === 'IPv4' && !address.internal)?.address;
}

describe('startWebServer over fixture tasks', () => {
  let fixture: WebFixture;
  let assetsDir: string;
  let server: RunningWebServer;

  beforeAll(async () => {
    fixture = await WebFixture.create();
    assetsDir = makeAssetsDir();
    server = await startWebServer({ app: fixture.app, env: fixedClock(), port: 0, watch: FAST_WATCH, assetsDir });
  });

  afterAll(async () => {
    await server.close();
    await fixture.dispose();
    fs.rmSync(assetsDir, { recursive: true, force: true });
  });

  function url(pathname: string): string {
    return new URL(pathname, server.url).toString();
  }

  async function getJson<Path extends keyof ResponseBodies>(
    pathname: Path
  ): Promise<{ status: number; body: ResponseBodies[Path] }> {
    const response = await fetch(url(pathname));

    return { status: response.status, body: (await response.json()) as ResponseBodies[Path] };
  }

  it('binds 127.0.0.1 only', async () => {
    expect(server.address).toMatchObject({ address: '127.0.0.1', family: 'IPv4' });
    expect(server.url).toBe(`http://127.0.0.1:${server.address.port}/`);

    const external = firstExternalIpv4();
    if (external === undefined) {
      return;
    }

    const refused = await new Promise<string>(resolve => {
      const socket = net.connect({ host: external, port: server.address.port });

      socket.on('connect', () => {
        socket.destroy();
        resolve('connected');
      });

      socket.on('error', (error: NodeJS.ErrnoException) => {
        resolve(error.code ?? 'error');
      });
    });

    expect(refused).toBe('ECONNREFUSED');
  });

  it('serves the same TaskView JSON as fac status --json', async () => {
    const cli = new CapturingCliContext(fixture.app);
    await buildProgram(cli).parseAsync(['status', '--json'], { from: 'user' });

    const { status, body } = await getJson('/api/tasks');

    expect(status).toBe(200);
    expect(body).toEqual(JSON.parse(cli.output));
  });

  it('serves the dashboard rows in TUI order with the workflow stages', async () => {
    const { status, body } = await getJson('/api/dashboard');

    expect(status).toBe(200);
    expect(body.stages).toEqual(['synthesize', 'build']);

    const expected = buildTaskRow(
      fixture.app,
      new RunLogCaches(fixture.app),
      readTaskRowSource(fixture.app, fixture.app.getTask('T-001'))
    );

    expect(body.tasks[0]).toEqual(JSON.parse(JSON.stringify(expected)));
  });

  it('serves the detail of a gated task and of a blocked task', async () => {
    const gated = await getJson('/api/tasks/T-001');
    const blocked = await getJson('/api/tasks/T-004');

    expect(gated.status).toBe(200);
    expect(gated.body.briefMarkdown).toContain('Let users log in.');
    expect(gated.body.chatTail.length).toBeGreaterThan(0);
    expect(gated.body.stats.taskId).toBe('T-001');
    expect(Array.isArray(gated.body.artifacts)).toBe(true);
    expect(Array.isArray(gated.body.decisions)).toBe(true);
    expect(gated.body.gate?.kind).toBe('questions');
    expect(JSON.stringify(gated.body.gate)).toContain(STORE_QUESTION);
    expect(gated.body.next?.kind).toBe('approve');
    expect(blocked.body.next?.kind).toBe('resume');
    expect(blocked.body.gate).toBeUndefined();
  });

  it('answers 404 JSON for an unknown task and an unknown path', async () => {
    const missingTask = await getJson('/api/tasks/T-999');
    const missingPath = await getJson('/api/nothing');

    expect(missingTask).toEqual({ status: 404, body: { error: 'no task T-999' } });
    expect(missingPath).toEqual({ status: 404, body: { error: 'not found' } });
  });

  it('answers 405 to writes on every route and changes no task file', async () => {
    const before = snapshot(fixture.app.paths.tasksDir);
    const routes = ['/', '/api/tasks', '/api/dashboard', '/api/tasks/T-001', '/api/events'];

    for (const route of routes) {
      for (const method of ['POST', 'PUT', 'DELETE']) {
        const response = await rawRequest(url(route), { method });
        expect(response.status, `${method} ${route}`).toBe(405);
        expect(response.headers.allow).toBe('GET');
      }
    }

    expect(snapshot(fixture.app.paths.tasksDir)).toEqual(before);
  });

  it('refuses a request whose Host is not this server', async () => {
    const response = await rawRequest(url('/api/tasks'), { host: `evil.example:${server.address.port}` });
    const localhost = await rawRequest(url('/api/tasks'), { host: `localhost:${server.address.port}` });

    expect(response.status).toBe(403);
    expect(localhost.status).toBe(200);
  });

  it('serves the page and its assets with security headers', async () => {
    const page = await fetch(url('/'));
    const script = await fetch(url('/assets/app.js'));
    const api = await fetch(url('/api/tasks'));

    expect(page.status).toBe(200);
    expect(await page.text()).toBe(INDEX_HTML);
    expect(page.headers.get('content-security-policy')).toContain("script-src 'self'");
    expect(page.headers.get('x-content-type-options')).toBe('nosniff');
    expect(script.status).toBe(200);
    expect(script.headers.get('content-type')).toContain('javascript');
    expect(api.headers.get('cache-control')).toBe('no-store');
  });

  it('streams a tasks event after a state.yaml rewrite', async () => {
    const events = await EventStreamReader.open(url('/api/events'));
    await new Promise(resolve => setTimeout(resolve, 300));

    fixture.retitle('T-001', 'Renamed');

    const text = await events.waitFor('"T-001"', 3000);
    expect(text).toContain('event: tasks');
    await events.cancel();
  });

  it('an open page hears of a rename', async () => {
    const polling = await startWebServer({ app: fixture.app, env: fixedClock(), port: 0, watch: FAST_POLL, assetsDir });
    onTestFinished(() => polling.close());
    const events = await EventStreamReader.open(new URL('/api/events', polling.url).toString());

    await fixture.app.rename('T-004', 'New title');

    const text = await events.waitFor('"T-004"', 3000);
    const { body } = await getJson('/api/dashboard');
    expect(text).toContain('event: tasks');
    expect(body.tasks.map(row => row.view.task).find(task => task.id === 'T-004')?.title).toBe('New title');
    await events.cancel();
  });
});

describe('GET /tasks/:id/boards/:name', () => {
  const BOARD = '<!doctype html><p>Dense</p>';

  /** A server over a task whose design/ holds the board `dense`. */
  async function openBoards(): Promise<{ taskDir: string; get: (pathname: string) => Promise<Response> }> {
    const fixture = await WebFixture.create(GateFixture.boardsGate());
    onTestFinished(() => fixture.dispose());
    const taskDir = fixture.app.paths.taskDir('T-001');
    fs.mkdirSync(path.join(taskDir, 'design'));
    fs.writeFileSync(path.join(taskDir, 'design', 'dense.dc.html'), BOARD);

    const server = await startWebServer({
      app: fixture.app,
      env: fixedClock(),
      port: 0,
      watch: FAST_WATCH,
      assetsDir: taskDir,
    });

    onTestFinished(() => server.close());

    return { taskDir, get: pathname => fetch(new URL(pathname, server.url)) };
  }

  it('serves a board as a page that can run no script and load nothing', async () => {
    const { get } = await openBoards();

    const response = await get('/tasks/T-001/boards/dense');

    expect(response.status).toBe(200);
    expect(await response.text()).toBe(BOARD);
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');

    expect(response.headers.get('content-security-policy')).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; sandbox"
    );
  });

  it.each([
    { name: 'an unknown board', pathname: '/tasks/T-001/boards/airy', error: 'no board airy' },
    { name: 'a path', pathname: '/tasks/T-001/boards/..%2Fbrief', error: 'no board ../brief' },
    { name: 'an unknown task', pathname: '/tasks/T-999/boards/dense', error: 'no task T-999' },
  ])('answers 404 for $name', async ({ pathname, error }) => {
    const { get } = await openBoards();

    const response = await get(pathname);

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error });
  });

  it('does not follow a link out of design/', async () => {
    const { taskDir, get } = await openBoards();
    fs.symlinkSync(path.join(taskDir, 'brief.md'), path.join(taskDir, 'design', 'brief.dc.html'));

    expect((await get('/tasks/T-001/boards/brief')).status).toBe(404);
  });
});

describe('startWebServer lifecycle', () => {
  function fakeApp(root: string): FakeFactoryApp {
    return new FakeFactoryApp(new FactoryPaths(root), [taskView('T-001', { status: 'ready' })]);
  }

  it('ends open event streams when it closes', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-web-close-'));

    const server = await startWebServer({
      app: fakeApp(root),
      env: fixedClock(),
      port: 0,
      watch: FAST_WATCH,
      assetsDir: root,
    });

    const events = await EventStreamReader.open(new URL('/api/events', server.url).toString());

    const closed = server.close();

    await expect(events.waitForEnd(1000)).resolves.toBeUndefined();
    await closed;
    await server.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('answers 404 for an unknown task of a fake app too', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-web-fake-'));

    const server = await startWebServer({
      app: fakeApp(root),
      env: fixedClock(),
      port: 0,
      watch: FAST_WATCH,
      assetsDir: root,
    });

    const response = await fetch(new URL('/api/tasks/T-999', server.url));

    expect(response.status).toBe(404);
    await server.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('rejects a taken port with PortInUseError naming the port and --port', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-web-port-'));
    const blocker = net.createServer();
    await new Promise<void>(resolve => blocker.listen(0, '127.0.0.1', resolve));
    const port = (blocker.address() as net.AddressInfo).port;

    const started = startWebServer({ app: fakeApp(root), env: fixedClock(), port, watch: FAST_WATCH, assetsDir: root });

    await expect(started).rejects.toThrow(PortInUseError);

    await expect(started).rejects.toThrow(
      `Port ${port} is already in use; choose another with --port <n> or omit --port.`
    );

    await new Promise(resolve => blocker.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  });
});
