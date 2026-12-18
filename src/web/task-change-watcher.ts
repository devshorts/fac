import { watch } from 'chokidar';
import fs from 'node:fs';
import path from 'node:path';

import type { TasksChangedEvent } from './web-api-contracts.js';

/** Milliseconds. */
export interface WatchOptions {
  /** Changes within this window after the first one produce one event. */
  coalesceMs: number;
  /** Interval of the mtime rescan that catches what the file watcher misses. */
  pollMs: number;
}

export const DEFAULT_WATCH: WatchOptions = { coalesceMs: 250, pollMs: 5000 };

type Listener = (event: TasksChangedEvent) => void;

export interface FileWatch {
  close(): Promise<void>;
}

/** `onChange` gets the absolute path of each changed file. */
export type WatchFiles = (dir: string, onChange: (file: string) => void) => FileWatch;

/** Watches the tasks dir with chokidar, down to <id>/runs/<run>.jsonl. */
const watchWithChokidar: WatchFiles = (dir, onChange) => {
  const watcher = watch(dir, { ignoreInitial: true, depth: 2 });

  watcher.on('all', (_event, file) => {
    onChange(file);
  });

  return watcher;
};

/** <id>/state.yaml, <id>/inbox.jsonl and <id>/runs/<run>.jsonl, relative to the tasks dir. */
const WATCHED_FILE = /^([^/]+)\/(?:state\.yaml|inbox\.jsonl|runs\/[^/]+\.jsonl)$/;

function taskIdOf(relativePath: string): string | undefined {
  return WATCHED_FILE.exec(relativePath.split(path.sep).join('/'))?.[1];
}

function listDir(dir: string): string[] {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

/** Every watched file under the tasks dir with its `<mtimeMs>:<size>` signature. */
function scanSignatures(tasksDir: string): Map<string, string> {
  const relativePaths = listDir(tasksDir).flatMap(id => [
    `${id}/state.yaml`,
    `${id}/inbox.jsonl`,
    ...listDir(path.join(tasksDir, id, 'runs')).map(name => `${id}/runs/${name}`),
  ]);

  const signatures = new Map<string, string>();

  for (const relativePath of relativePaths.filter(candidate => taskIdOf(candidate) !== undefined)) {
    try {
      const stat = fs.statSync(path.join(tasksDir, relativePath));
      signatures.set(relativePath, `${stat.mtimeMs}:${stat.size}`);
    } catch {
      continue;
    }
  }

  return signatures;
}

function changedTaskIds(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): string[] {
  const paths = new Set([...before.keys(), ...after.keys()]);

  return [...paths].filter(file => before.get(file) !== after.get(file)).flatMap(file => taskIdOf(file) ?? []);
}

/**
 * Tells subscribers which tasks' state, inbox or run logs changed. chokidar reports changes as they happen; a slow
 * rescan of mtimes and sizes catches what it misses. Bursts within coalesceMs become one event.
 */
export class TaskChangeWatcher {
  private flushTimer: NodeJS.Timeout | undefined;
  private readonly listeners = new Set<Listener>();
  private readonly pending = new Set<string>();
  private readonly rescanTimer: NodeJS.Timeout;
  private signatures: Map<string, string>;
  private readonly watcher: FileWatch;

  constructor(
    private readonly tasksDir: string,
    private readonly options: WatchOptions,
    watchFiles: WatchFiles = watchWithChokidar
  ) {
    this.signatures = scanSignatures(tasksDir);

    this.rescanTimer = setInterval(() => {
      this.rescan();
    }, options.pollMs);

    this.watcher = watchFiles(tasksDir, file => {
      this.mark(taskIdOf(path.relative(tasksDir, file)));
    });
  }

  async close(): Promise<void> {
    clearInterval(this.rescanTimer);
    clearTimeout(this.flushTimer);
    this.listeners.clear();
    await this.watcher.close();
  }

  /** Returns the unsubscribe function. */
  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  }

  /** Re-reads the signatures first, so the rescan does not report these changes a second time. */
  private flush(): void {
    this.flushTimer = undefined;
    this.signatures = scanSignatures(this.tasksDir);
    const event = { taskIds: [...this.pending].toSorted() };
    this.pending.clear();

    this.listeners.forEach(listener => {
      listener(event);
    });
  }

  private mark(taskId: string | undefined): void {
    if (taskId === undefined) {
      return;
    }
    this.pending.add(taskId);

    this.flushTimer ??= setTimeout(() => {
      this.flush();
    }, this.options.coalesceMs);
  }

  private rescan(): void {
    const next = scanSignatures(this.tasksDir);

    changedTaskIds(this.signatures, next).forEach(id => {
      this.mark(id);
    });
  }
}
