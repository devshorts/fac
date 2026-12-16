import type { Context } from 'hono';

import { streamSSE } from 'hono/streaming';

import type { TaskChangeWatcher } from './task-change-watcher.js';

import { TASKS_EVENT, type TasksChangedEvent } from './web-api-contracts.js';

const PING_MS = 15_000;

/** Open SSE streams; ending one lets its handler return, which closes the response. */
export class EventStreams {
  private readonly enders = new Set<() => void>();

  constructor(private readonly watcher: TaskChangeWatcher) {}

  endAll(): void {
    this.enders.forEach(end => {
      end();
    });

    this.enders.clear();
  }

  respond(c: Context): Response {
    return streamSSE(c, async stream => {
      const ended = new Promise<void>(resolve => {
        this.enders.add(resolve);
        stream.onAbort(resolve);
      });

      const unsubscribe = this.watcher.subscribe((event: TasksChangedEvent) => {
        void stream.writeSSE({ event: TASKS_EVENT, data: JSON.stringify(event) });
      });

      const ping = setInterval(() => void stream.write(': ping\n\n'), PING_MS);
      await stream.write(': connected\n\n');
      await ended;
      clearInterval(ping);
      unsubscribe();
    });
  }
}
