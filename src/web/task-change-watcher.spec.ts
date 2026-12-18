import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { TasksChangedEvent } from './web-api-contracts.js';

import { type FileWatch, TaskChangeWatcher, type WatchFiles } from './task-change-watcher.js';

const TASK_IDS = ['T-001', 'T-002'];
const COALESCE_MS = 100;
const POLL_MS = 1000;

class FakeFileWatch implements FileWatch {
  closed = false;
  private onChange: ((file: string) => void) | undefined;

  close(): Promise<void> {
    this.closed = true;

    return Promise.resolve();
  }

  report(file: string): void {
    this.onChange?.(file);
  }

  readonly start: WatchFiles = (_dir, onChange) => {
    this.onChange = onChange;

    return this;
  };
}

class WatcherHarness {
  readonly events: TasksChangedEvent[] = [];
  readonly fileWatch = new FakeFileWatch();
  readonly watcher: TaskChangeWatcher;

  private constructor(private readonly tasksDir: string) {
    for (const id of TASK_IDS) {
      fs.mkdirSync(path.join(tasksDir, id, 'runs'), { recursive: true });
      this.write(id, 'state.yaml', { status: 'ready' });
    }

    this.watcher = new TaskChangeWatcher(tasksDir, { coalesceMs: COALESCE_MS, pollMs: POLL_MS }, this.fileWatch.start);

    this.watcher.subscribe(event => this.events.push(event));
  }

  static start(): WatcherHarness {
    vi.useFakeTimers();
    const harness = new WatcherHarness(fs.mkdtempSync(path.join(os.tmpdir(), 'fac-watch-')));

    onTestFinished(async () => {
      await harness.watcher.close();
      vi.useRealTimers();
      fs.rmSync(harness.tasksDir, { recursive: true, force: true });
    });

    return harness;
  }

  async advance(ms: number): Promise<void> {
    await vi.advanceTimersByTimeAsync(ms);
  }

  change(id: string, name: string): void {
    this.fileWatch.report(this.write(id, name, { changed: name }));
  }

  /** One JSON line: valid in state.yaml and in a .jsonl file. The watcher compares only mtime and size. */
  write(id: string, name: string, content: Record<string, string>): string {
    const file = path.join(this.tasksDir, id, name);
    fs.writeFileSync(file, `${JSON.stringify(content)}\n`);

    return file;
  }
}

describe('TaskChangeWatcher', () => {
  it('emits the task id once the coalesce window ends after a state.yaml change', async () => {
    const harness = WatcherHarness.start();

    harness.change('T-002', 'state.yaml');
    await harness.advance(COALESCE_MS);

    expect(harness.events).toEqual([{ taskIds: ['T-002'] }]);
  });

  it('coalesces five changes within the window into one event', async () => {
    const harness = WatcherHarness.start();

    for (let index = 0; index < 5; index += 1) {
      harness.change('T-001', 'state.yaml');
      await harness.advance(10);
    }
    await harness.advance(COALESCE_MS * 3);

    expect(harness.events).toEqual([{ taskIds: ['T-001'] }]);
  });

  it('reports inbox and run log changes and ignores other files', async () => {
    const harness = WatcherHarness.start();

    harness.change('T-001', 'plan.md');
    await harness.advance(COALESCE_MS);
    const afterPlan = [...harness.events];
    harness.change('T-002', 'inbox.jsonl');
    harness.change('T-001', path.join('runs', 'r1.jsonl'));
    await harness.advance(COALESCE_MS);

    expect(afterPlan).toEqual([]);
    expect(harness.events).toEqual([{ taskIds: ['T-001', 'T-002'] }]);
  });

  it('catches a change the file watch did not report by rescanning', async () => {
    const harness = WatcherHarness.start();

    harness.write('T-001', 'state.yaml', { status: 'blocked', more: 'bytes' });
    await harness.advance(POLL_MS + COALESCE_MS);

    expect(harness.events).toEqual([{ taskIds: ['T-001'] }]);
  });

  it('reports a change once when the rescan sees what the file watch already reported', async () => {
    const harness = WatcherHarness.start();

    harness.change('T-001', 'state.yaml');
    await harness.advance(POLL_MS + COALESCE_MS);

    expect(harness.events).toEqual([{ taskIds: ['T-001'] }]);
  });

  it('closes the file watch and emits nothing after close', async () => {
    const harness = WatcherHarness.start();

    harness.change('T-001', 'state.yaml');
    await harness.watcher.close();
    harness.write('T-002', 'state.yaml', { status: 'done', after: 'close' });
    await harness.advance(POLL_MS + COALESCE_MS);

    expect(harness.fileWatch.closed).toBe(true);
    expect(harness.events).toEqual([]);
  });
});
