import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { createAdaptorServer } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { type Context, Hono, type MiddlewareHandler } from 'hono';
import { fileURLToPath } from 'node:url';

import type { FactoryAppApi, TaskView } from '../engine/engine-contracts.js';
import type { RuntimeEnv } from '../env/runtime-env.js';
import type { ApiError } from './web-api-contracts.js';

import { FactoryError } from '../engine/errors.js';
import { BOARD_CONTENT_SECURITY_POLICY, readBoard } from './board-page.js';
import { EventStreams } from './event-streams.js';
import { RunLogCaches } from './run-log-caches.js';
import { TaskChangeWatcher, type WatchOptions } from './task-change-watcher.js';
import { buildTaskDetailResponse } from './task-detail-response.js';
import { buildDashboardResponse } from './task-row.js';

const HOSTNAME = '127.0.0.1';

const CONTENT_SECURITY_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:";

export interface WebServerOptions {
  app: FactoryAppApi;
  /** The clock that open runs and waiting time are measured with. */
  env: Pick<RuntimeEnv, 'now'>;
  /** 0 = OS-assigned. */
  port: number;
  watch: WatchOptions;
  /** The built page; the CLI passes webUiDir(). */
  assetsDir: string;
}

export interface RunningWebServer {
  /** http://127.0.0.1:<port>/ */
  readonly url: string;
  readonly address: AddressInfo;
  /** Ends every open event stream, closes the watcher and every connection, then resolves once the listener is closed. Idempotent. */
  close(): Promise<void>;
}

export class PortInUseError extends FactoryError {
  constructor(port: number) {
    super(`Port ${port} is already in use; choose another with --port <n> or omit --port.`);
  }
}

/** dist/web-ui, where `vite build` writes the page; this module runs from dist/web. */
export function webUiDir(): string {
  return fileURLToPath(new URL('../web-ui/', import.meta.url));
}

function apiError(c: Context, status: 403 | 404 | 405 | 500, error: string): Response {
  return c.json<ApiError>({ error }, status);
}

/** Only Host 127.0.0.1:<port> or localhost:<port>, so a DNS-rebound page on another name cannot read the API. */
function hostGuard(port: () => number): MiddlewareHandler {
  return async (c, next) => {
    const allowed = [`${HOSTNAME}:${port()}`, `localhost:${port()}`];
    if (!allowed.includes(c.req.header('host') ?? '')) {
      return apiError(c, 403, 'forbidden host');
    }
    await next();
  };
}

const readOnly: MiddlewareHandler = async (c, next) => {
  if (c.req.method !== 'GET') {
    c.header('Allow', 'GET');

    return apiError(c, 405, 'method not allowed; this server is read-only');
  }
  await next();
};

const securityHeaders: MiddlewareHandler = async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  if (c.res.headers.get('Content-Security-Policy') === null) {
    c.header('Content-Security-Policy', CONTENT_SECURITY_POLICY);
  }
  if (c.req.path.startsWith('/api/')) {
    c.header('Cache-Control', 'no-store');
  }
};

/** Runs `respond` with the task; 404 when no task has the id. */
function withTask(c: Context, app: FactoryAppApi, respond: (view: TaskView) => Response): Response {
  const id = c.req.param('id') ?? '';
  try {
    return respond(app.getTask(id));
  } catch (error) {
    if (error instanceof FactoryError) {
      return apiError(c, 404, `no task ${id}`);
    }
    throw error;
  }
}

function boardResponse(c: Context, taskDir: string): Response {
  const name = c.req.param('name') ?? '';
  const board = readBoard(taskDir, name);
  if (board === undefined) {
    return apiError(c, 404, `no board ${name}`);
  }

  return c.body(board, 200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': BOARD_CONTENT_SECURITY_POLICY,
  });
}

function routes(options: WebServerOptions, streams: EventStreams, port: () => number): Hono {
  const { app, env } = options;
  const logs = new RunLogCaches(app);
  const web = new Hono();
  web.use(securityHeaders, hostGuard(port), readOnly);
  web.get('/api/tasks', c => c.json(app.listTasks()));
  web.get('/api/dashboard', c => c.json(buildDashboardResponse(app, logs)));

  web.get('/api/tasks/:id', c =>
    withTask(c, app, view => c.json(buildTaskDetailResponse(app, logs, { view, now: env.now() })))
  );

  web.get('/tasks/:id/boards/:name', c => withTask(c, app, view => boardResponse(c, app.paths.taskDir(view.task.id))));

  web.get('/api/events', c => streams.respond(c));
  web.get('/', serveStatic({ root: options.assetsDir, path: 'index.html' }));
  web.get('/assets/*', serveStatic({ root: options.assetsDir }));
  web.notFound(c => apiError(c, 404, 'not found'));
  web.onError((error, c) => apiError(c, 500, error.message));

  return web;
}

function listen(server: Server, port: number): Promise<AddressInfo> {
  return new Promise((resolve, reject) => {
    server.once('error', (error: NodeJS.ErrnoException) => {
      reject(error.code === 'EADDRINUSE' ? new PortInUseError(port) : error);
    });

    server.listen(port, HOSTNAME, () => {
      resolve(server.address() as AddressInfo);
    });
  });
}

/** Serves the dashboard page and its read-only JSON API on 127.0.0.1. */
export async function startWebServer(options: WebServerOptions): Promise<RunningWebServer> {
  const watcher = new TaskChangeWatcher(options.app.paths.tasksDir, options.watch);
  const streams = new EventStreams(watcher);
  let boundPort = options.port;
  const web = routes(options, streams, () => boundPort);
  const server = createAdaptorServer({ fetch: web.fetch, hostname: HOSTNAME }) as Server;

  let address: AddressInfo;
  try {
    address = await listen(server, options.port);
  } catch (error) {
    await watcher.close();
    throw error;
  }

  boundPort = address.port;

  let closing: Promise<void> | undefined;

  const close = async (): Promise<void> => {
    streams.endAll();
    await watcher.close();

    await new Promise<void>(resolve => {
      server.close(() => {
        resolve();
      });

      server.closeAllConnections();
    });
  };

  return {
    url: `http://${HOSTNAME}:${address.port}/`,
    address,
    close: () => (closing ??= close()),
  };
}
