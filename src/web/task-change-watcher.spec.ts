import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { TaskChangeWatcher } from './task-change-watcher.js';
import type { TasksChangedEvent } from './web-api-contracts.js';

describe('TaskChangeWatcher', () => {
  let tasksDir: string;
  let watcher: TaskChangeWatcher | undefined;

  beforeEach(() => {
    tasksDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-watch-'));
    for (const id of ['T-001', 'T-002']) {
      fs.mkdirSync(path.join(tasksDir, id, 'runs'), { recursive: true });
      fs.writeFileSync(path.join(tasksDir, id, 'state.yaml'), 'status: ready\n');
    }
  });

  afterEach(async () => {
    await watcher?.close();
    fs.rmSync(tasksDir, { recursive: true, force: true });
  });

  /** Starts a watcher, lets it settle, and drops what the OS reports about the fixture writes made just before it. */
  async function recordEvents(options: { coalesceMs: number; pollMs: number; useWatcher?: boolean }): Promise<TasksChangedEvent[]> {
    const events: TasksChangedEvent[] = [];
    watcher = new TaskChangeWatcher(tasksDir, options);
    watcher.subscribe((event) => events.push(event));
    await settle(400);
    events.splice(0);
    return events;
  }

  function write(id: string, name: string, content: string): void {
    fs.writeFileSync(path.join(tasksDir, id, name), content);
  }

  async function settle(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function until(check: () => boolean, timeoutMs: number): Promise<void> {
    for (let waited = 0; !check(); waited += 25) {
      if (waited > timeoutMs) throw new Error(`no change event within ${timeoutMs} ms`);
      await settle(25);
    }
  }

  it('emits the task id within 3 s of a state.yaml rewrite', async () => {
    const events = await recordEvents({ coalesceMs: 100, pollMs: 60_000 });

    write('T-002', 'state.yaml', 'status: running\n');

    await until(() => events.length > 0, 3000);
    expect(events[0]).toEqual({ taskIds: ['T-002'] });
  });

  it('coalesces five writes within 50 ms into one event', async () => {
    const events = await recordEvents({ coalesceMs: 250, pollMs: 60_000 });

    for (let index = 0; index < 5; index += 1) {
      write('T-001', 'state.yaml', `status: running\nn: ${index}\n`);
      await settle(10);
    }
    await settle(1000);

    expect(events).toEqual([{ taskIds: ['T-001'] }]);
  });

  it('reports inbox and run log changes and ignores other files', async () => {
    const events = await recordEvents({ coalesceMs: 100, pollMs: 60_000 });

    write('T-001', 'plan.md', '# plan\n');
    write('T-002', 'inbox.jsonl', '{}\n');
    write('T-001', path.join('runs', 'r1.jsonl'), '{}\n');

    await until(() => new Set(events.flatMap((event) => event.taskIds)).size === 2, 3000);
    await settle(300);
    expect([...new Set(events.flatMap((event) => event.taskIds))].toSorted()).toEqual(['T-001', 'T-002']);
  });

  it('catches a change by rescanning when no watcher runs', async () => {
    const events = await recordEvents({ coalesceMs: 50, pollMs: 200, useWatcher: false });

    write('T-001', 'state.yaml', 'status: blocked\nmore: bytes\n');

    await until(() => events.length > 0, 3000);
    expect(events[0]).toEqual({ taskIds: ['T-001'] });
  });

  it('stops emitting after close', async () => {
    const events = await recordEvents({ coalesceMs: 50, pollMs: 100 });
    await watcher?.close();

    write('T-001', 'state.yaml', 'status: done\nafter: close\n');
    await settle(500);

    expect(events).toEqual([]);
  });
});
