import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';

import type { RuntimeEnv } from '../env/runtime-env.js';
import type { FactoryPaths } from '../paths/factory-paths.js';
import type { DependencyEdit, DependencyWaitDecision, DriverLock, LiveDriver, TaskStore } from './task-store.js';

import { FactoryError } from '../engine/errors.js';
import { type LockContent, LockContentSchema, PidLockFile, type PidProbe, probePid } from './pid-lock-file.js';
import { StateLock } from './state-lock.js';
import { type InboxEvent, InboxEventSchema, type TaskState, TaskStateSchema } from './task-state.js';

const TASK_ID = /^T-(\d{3,})$/;
const CARRIAGE_RETURN = 0x0d;

export interface FileTaskStoreOptions {
  isPidAlive?: PidProbe;
  pid?: number;
  /** Blocks the thread between tries for the state lock; see StateLockOptions. */
  wait?: (ms: number) => void;
}

export class FileTaskStore implements TaskStore {
  private readonly isPidAlive: PidProbe;
  private readonly pid: number;
  private readonly stateLock: StateLock;

  constructor(
    private readonly paths: FactoryPaths,
    private readonly env: RuntimeEnv,
    options: FileTaskStoreOptions = {}
  ) {
    this.isPidAlive = options.isPidAlive ?? probePid;
    this.pid = options.pid ?? process.pid;

    this.stateLock = new StateLock({
      path: paths.stateLockFile,
      pid: this.pid,
      isPidAlive: this.isPidAlive,
      uniqueSuffix: () => env.uuid(),
      now: () => env.now(),
      wait: options.wait,
    });
  }

  acquireBriefLock(taskId: string): DriverLock | undefined {
    return this.acquire(this.paths.briefLockFile(taskId));
  }

  acquireLock(taskId: string): DriverLock | undefined {
    return this.acquire(this.paths.lockFile(taskId));
  }

  acquireLockInFreeSlot(taskId: string, slots: number): DriverLock | undefined {
    return this.stateLock.run(() => {
      const others = this.taskIds().filter(id => id !== taskId && this.isDriverAlive(id));

      return others.length < slots ? this.acquireLock(taskId) : undefined;
    });
  }

  allocateId(): string {
    fs.mkdirSync(this.paths.tasksDir, { recursive: true });

    for (let n = this.highestTaskNumber() + 1; ; n += 1) {
      const id = formatTaskId(n);
      if (this.tryMkdir(this.paths.taskDir(id))) {
        return id;
      }
    }
  }

  appendInbox(taskId: string, event: InboxEvent): void {
    const valid = InboxEventSchema.parse(event);
    fs.appendFileSync(this.paths.inboxFile(taskId), `${JSON.stringify(valid)}\n`);
  }

  backdateTaskFile(taskId: string, name: string): Date | undefined {
    const mtime = this.taskFileMtime(taskId, name);
    if (mtime === undefined) {
      return undefined;
    }

    const earlier = new Date((Math.floor(mtime.getTime() / 1000) - 1) * 1000);
    fs.utimesSync(this.taskFilePath(taskId, name), earlier, earlier);

    return this.taskFileMtime(taskId, name);
  }

  contentSignature(taskId: string, fileNames: readonly string[]): string {
    const files = [this.paths.stateFile(taskId), ...fileNames.map(name => this.taskFilePath(taskId, name))];

    return files.map(fileSignature).join('|');
  }

  editDependencies<T>(edit: (edit: DependencyEdit) => T): T {
    return this.stateLock.run(() =>
      edit({
        tasks: this.list(),
        setDependsOn: (taskId, dependsOn) => {
          this.writeState({ ...this.load(taskId), dependsOn: [...dependsOn] });
        },
      })
    );
  }

  init(state: TaskState): void {
    this.stateLock.run(() => this.writeState(state));
  }

  isBriefUpdateRunning(taskId: string): boolean {
    return this.lockFile(this.paths.briefLockFile(taskId)).isHeldByLiveProcess();
  }

  isDriverAlive(taskId: string): boolean {
    return this.lockFile(this.paths.lockFile(taskId)).isHeldByLiveProcess();
  }

  list(): TaskState[] {
    return this.taskIds()
      .map(id => this.tryLoad(id))
      .filter((state): state is TaskState => state !== undefined);
  }

  listTaskFiles(taskId: string): string[] {
    return fs
      .readdirSync(this.paths.taskDir(taskId), { withFileTypes: true })
      .filter(entry => entry.isFile())
      .map(entry => entry.name)
      .toSorted();
  }

  liveDriver(taskId: string): LiveDriver | undefined {
    return this.lockFile(this.paths.lockFile(taskId)).liveHolder();
  }

  load(taskId: string): TaskState {
    let raw: string;
    try {
      raw = fs.readFileSync(this.paths.stateFile(taskId), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new FactoryError(`No task ${taskId}`);
      }
      throw error;
    }

    return TaskStateSchema.parse(YAML.parse(raw));
  }

  readInbox(taskId: string, fromLine: number): { events: InboxEvent[]; nextCursor: number } {
    const lines = completeLines(this.readOptional(this.paths.inboxFile(taskId)) ?? '');

    const events = lines
      .slice(fromLine)
      .map(parseInboxLine)
      .filter((event): event is InboxEvent => event !== undefined);

    return { events, nextCursor: Math.max(fromLine, lines.length) };
  }

  readTaskFile(taskId: string, name: string): string | undefined {
    return this.readOptional(this.taskFilePath(taskId, name));
  }

  removeTaskFile(taskId: string, name: string): void {
    fs.rmSync(this.taskFilePath(taskId, name), { force: true });
  }

  replaceFirstLine(taskId: string, name: string, change: { from: string; to: string }): void {
    const filePath = this.taskFilePath(taskId, name);
    const content = this.readOptionalBytes(filePath);
    if (content === undefined) {
      return;
    }
    const end = firstLineEnd(content);
    if (!content.subarray(0, end).equals(Buffer.from(change.from))) {
      return;
    }

    const replaced = Buffer.concat([Buffer.from(change.to), content.subarray(end)]);
    this.writeAtomically(filePath, replaced, fs.statSync(filePath).mtime);
  }

  save(state: TaskState): TaskState {
    return this.stateLock.run(() => {
      const dependsOn = this.tryLoad(state.id)?.dependsOn ?? state.dependsOn;

      return this.writeState({ ...state, dependsOn });
    });
  }

  settleDependencyWait(taskId: string, decide: DependencyWaitDecision): TaskState {
    return this.stateLock.run(() => {
      const task = this.load(taskId);
      const next = decide(task, this.list());

      return next === task ? task : this.writeState(next);
    });
  }

  taskFileMtime(taskId: string, name: string): Date | undefined {
    try {
      return fs.statSync(this.taskFilePath(taskId, name)).mtime;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return undefined;
      }
      throw error;
    }
  }

  taskIds(): string[] {
    let entries: string[];
    try {
      entries = fs.readdirSync(this.paths.tasksDir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return [];
      }
      throw error;
    }

    return entries.filter(entry => TASK_ID.test(entry)).sort((a, b) => taskNumber(a) - taskNumber(b));
  }

  writeTaskFile(taskId: string, name: string, content: string): void {
    const filePath = this.taskFilePath(taskId, name);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    this.writeAtomically(filePath, content);
  }

  private acquire(lockPath: string): DriverLock | undefined {
    return this.lockFile(lockPath).acquire({ pid: this.pid, startedAt: this.env.now().toISOString() });
  }

  private highestTaskNumber(): number {
    return this.taskIds().reduce((highest, id) => Math.max(highest, taskNumber(id)), 0);
  }

  private lockFile(lockPath: string): PidLockFile<LockContent> {
    return new PidLockFile({
      path: lockPath,
      schema: LockContentSchema,
      isOwnerAlive: owner => this.isPidAlive(owner.pid),
      uniqueSuffix: () => this.env.uuid(),
      now: () => this.env.now(),
    });
  }

  private readOptional(filePath: string): string | undefined {
    return this.readOptionalBytes(filePath)?.toString('utf8');
  }

  private readOptionalBytes(filePath: string): Buffer | undefined {
    try {
      return fs.readFileSync(filePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return undefined;
      }
      throw error;
    }
  }

  private taskFilePath(taskId: string, name: string): string {
    const taskDir = this.paths.taskDir(taskId);
    const filePath = path.resolve(taskDir, name);
    if (!filePath.startsWith(`${taskDir}${path.sep}`)) {
      throw new FactoryError(`Task file name must stay inside the task folder: ${name}`);
    }

    return filePath;
  }

  private tryLoad(taskId: string): TaskState | undefined {
    try {
      return this.load(taskId);
    } catch {
      return undefined;
    }
  }

  private tryMkdir(dir: string): boolean {
    try {
      fs.mkdirSync(dir);

      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        return false;
      }
      throw error;
    }
  }

  private writeAtomically(filePath: string, content: Buffer | string, mtime?: Date): void {
    const tmp = `${filePath}.${this.env.uuid()}.tmp`;
    fs.writeFileSync(tmp, content);
    if (mtime !== undefined) {
      fs.utimesSync(tmp, mtime, mtime);
    }
    fs.renameSync(tmp, filePath);
  }

  /** Call only while the state lock is held. */
  private writeState(state: TaskState): TaskState {
    const valid = TaskStateSchema.parse(state);
    this.writeAtomically(this.paths.stateFile(valid.id), YAML.stringify(valid));

    return valid;
  }
}

/** The inode and change time catch a rewrite that keeps both the size and the modification time. */
function fileSignature(filePath: string): string {
  const stat = fs.statSync(filePath, { bigint: true, throwIfNoEntry: false });

  return stat === undefined ? 'missing' : `${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
}

/** Index just past the first line's text, before its \n or \r\n. */
function firstLineEnd(content: Buffer): number {
  const newline = content.indexOf('\n');
  if (newline === -1) {
    return content.length;
  }

  return content.subarray(0, newline).at(-1) === CARRIAGE_RETURN ? newline - 1 : newline;
}

function formatTaskId(n: number): string {
  return `T-${String(n).padStart(3, '0')}`;
}

function taskNumber(taskId: string): number {
  return Number(TASK_ID.exec(taskId)?.[1] ?? 0);
}

/** A trailing line without its newline may still be mid-append, so it is not consumed yet. */
function completeLines(content: string): string[] {
  const lines = content.split('\n');
  lines.pop();

  return lines;
}

function parseInboxLine(line: string): InboxEvent | undefined {
  try {
    const parsed = InboxEventSchema.safeParse(JSON.parse(line));

    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}
