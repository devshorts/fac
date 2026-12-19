import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { RuntimeEnv } from '../env/runtime-env.js';
import type { TaskState } from './task-state.js';

import { FactoryPaths } from '../paths/factory-paths.js';
import { FileTaskStore } from './file-task-store.js';

const NOW = '2026-01-02T03:04:05.000Z';

class CountingEnv implements RuntimeEnv {
  private next = 0;

  now(): Date {
    return new Date(NOW);
  }

  uuid(): string {
    this.next += 1;

    return `uuid-${this.next}`;
  }
}

function sampleState(id: string): TaskState {
  return {
    id,
    title: `Task ${id}`,
    kind: 'change',
    branch: `fac/${id}`,
    worktree: `.factory/worktrees/${id}`,
    baseRef: 'abc123',
    stage: 'intake',
    status: 'ready',
    setupDone: false,
    loops: {},
    conflictLoops: {},
    cycles: 0,
    inboxCursor: 0,
    runs: [],
    dependsOn: [],
    createdAt: NOW,
    updatedAt: NOW,
  };
}

const PRE_QUEUE_STATE_YAML = `id: T-003
title: Dark mode
branch: factory/T-003-dark-mode
worktree: .factory/worktrees/T-003
baseRef: dd1d01bcb7d85827c61e1d51870f5fe0b9b71d47
stage: intake
status: ready
setupDone: false
loops: {}
inboxCursor: 0
runs: []
createdAt: 2026-12-15T01:52:51.351Z
updatedAt: 2026-12-15T01:52:51.351Z
`;

const LEGACY_STATE_YAML = `id: T-001
title: Record wall time
branch: factory/T-001-record-wall-time
worktree: .factory/worktrees/T-001
baseRef: dd1d01bcb7d85827c61e1d51870f5fe0b9b71d47
stage: build
status: running
setupDone: true
loops: {}
inboxCursor: 1
runs:
  - runId: ba9293cc-4ae0-4310-816d-d90c1025e375
    stage: intake
    kind: setup
    startedAt: 2026-12-15T01:52:51.351Z
    endedAt: 2026-12-15T01:52:52.963Z
    exitCode: 0
    logPath: runs/ba9293cc-4ae0-4310-816d-d90c1025e375.jsonl
  - runId: 66c741c8-fc30-409f-ad52-9ef9a27400d0
    stage: intake
    kind: persona
    persona: intake
    runner: claude
    sessionId: 919f5e09-ec94-4c96-a105-e5587f846fa9
    startedAt: 2026-12-15T01:52:52.966Z
    endedAt: 2026-12-15T01:53:54.011Z
    exitCode: 0
    logPath: runs/66c741c8-fc30-409f-ad52-9ef9a27400d0.jsonl
  - runId: 7a1f20aa-0d3e-4c55-9e57-31c0b6f1e2d4
    stage: build
    kind: command
    startedAt: 2026-12-15T02:13:43.767Z
    endedAt: 2026-12-15T02:13:45.002Z
    exitCode: 1
    logPath: runs/7a1f20aa-0d3e-4c55-9e57-31c0b6f1e2d4.jsonl
createdAt: 2026-12-15T01:52:50.849Z
updatedAt: 2026-12-15T02:13:45.004Z
`;

const PATH_HOLD_STATE_YAML = `id: T-004
title: Change the schema
branch: factory/T-004-change-the-schema
worktree: .factory/worktrees/T-004
baseRef: dd1d01bcb7d85827c61e1d51870f5fe0b9b71d47
stage: build
status: awaiting_gate
pathHold:
  files:
    - a.sql
  contents:
    a.sql: a.sql@1
approvedPaths:
  - b.sql
inboxCursor: 0
runs: []
createdAt: 2026-12-15T01:52:50.849Z
updatedAt: 2026-12-15T02:13:45.004Z
`;

function deadPid(): number {
  return spawnSync('true').pid;
}

describe('FileTaskStore', () => {
  let paths: FactoryPaths;
  let store: FileTaskStore;

  beforeEach(() => {
    paths = new FactoryPaths(fs.mkdtempSync(path.join(os.tmpdir(), 'fac-store-')));
    store = new FileTaskStore(paths, new CountingEnv());
  });

  afterEach(() => {
    fs.rmSync(paths.repoRoot, { recursive: true, force: true });
  });

  describe('allocateId', () => {
    it('starts at T-001', () => {
      expect(store.allocateId()).toBe('T-001');
    });

    it('continues after the highest existing task folder', () => {
      fs.mkdirSync(paths.taskDir('T-007'), { recursive: true });

      expect(store.allocateId()).toBe('T-008');
      expect(store.allocateId()).toBe('T-009');
    });

    it('creates the task folder', () => {
      const id = store.allocateId();

      expect(fs.statSync(paths.taskDir(id)).isDirectory()).toBe(true);
    });
  });

  describe('state', () => {
    it('round-trips through save and load', () => {
      const id = store.allocateId();
      const state = { ...sampleState(id), note: 'waiting' };

      store.init(state);

      expect(store.load(id)).toEqual(state);
    });

    it('loads a state.yaml written before runs carried duration and usage', () => {
      fs.mkdirSync(paths.taskDir('T-001'), { recursive: true });
      fs.writeFileSync(paths.stateFile('T-001'), LEGACY_STATE_YAML);

      const loaded = store.load('T-001');

      expect(loaded.runs).toHaveLength(3);
      expect(loaded.runs[1]).not.toHaveProperty('durationMs');
      expect(loaded.runs[1]).not.toHaveProperty('inputTokens');
      expect(loaded.runs[1]).not.toHaveProperty('costUsd');
      expect(loaded.size).toBeUndefined();
      expect(loaded).not.toHaveProperty('conflictFix');
      expect(loaded).not.toHaveProperty('repliedStage');
    });

    it('round-trips a replied stage', () => {
      const id = store.allocateId();
      const state: TaskState = { ...sampleState(id), repliedStage: 'plan' };

      store.init(state);

      expect(store.load(id)).toEqual(state);
    });

    it('round-trips a pending conflict fix', () => {
      const id = store.allocateId();
      const state: TaskState = { ...sampleState(id), conflictFix: { stage: 'merge', skips: ['structure', 'review'] } };

      store.init(state);

      expect(store.load(id)).toEqual(state);
    });

    it('round-trips a size and a skipped run without a log', () => {
      const id = store.allocateId();

      const skipped = {
        runId: 'r1',
        stage: 'plan',
        kind: 'skipped' as const,
        startedAt: NOW,
        endedAt: NOW,
        skipReason: 'size small is not in [medium, large]',
      };

      const state: TaskState = { ...sampleState(id), size: { value: 'small', source: 'given' }, runs: [skipped] };

      store.init(state);

      expect(store.load(id)).toEqual(state);
    });

    it('drops approvedPaths and the path-hold file list written by older versions', () => {
      fs.mkdirSync(paths.taskDir('T-004'), { recursive: true });
      fs.writeFileSync(paths.stateFile('T-004'), PATH_HOLD_STATE_YAML);

      const loaded = store.load('T-004');
      store.save(loaded);

      expect(loaded).not.toHaveProperty('approvedPaths');
      expect(loaded.pathHold).toEqual({ contents: { 'a.sql': 'a.sql@1' } });
      const written = fs.readFileSync(paths.stateFile('T-004'), 'utf8');
      expect(written).not.toContain('approvedPaths');
      expect(written).not.toContain('files:');
    });

    it('loads a pre-queue state.yaml with no dependencies and no hold', () => {
      fs.mkdirSync(paths.taskDir('T-003'), { recursive: true });
      fs.writeFileSync(paths.stateFile('T-003'), PRE_QUEUE_STATE_YAML);

      const loaded = store.load('T-003');

      expect(loaded.dependsOn).toEqual([]);
      expect(loaded).not.toHaveProperty('hold');
      expect(loaded).not.toHaveProperty('queueRank');
      expect(loaded).not.toHaveProperty('parent');
      expect(loaded).not.toHaveProperty('stack');
    });

    it('round-trips queue rank, dependencies and hold', () => {
      const id = store.allocateId();

      const state: TaskState = {
        ...sampleState(id),
        queueRank: 'a0',
        dependsOn: ['T-008'],
        hold: { source: 'skill', reason: 'waits for T-011' },
      };

      store.init(state);

      expect(store.load(id)).toEqual(state);
    });

    it('round-trips a stack', () => {
      const id = store.allocateId();
      const stack = { taskId: 'T-008', branch: 'factory/T-008-api', landed: false };
      store.init({ ...sampleState(id), stack });

      expect(store.load(id).stack).toEqual(stack);
    });

    it('round-trips a ticket', () => {
      const id = store.allocateId();
      const ticket = { source: 'Linear', id: 'ENG-123', url: 'https://linear.app/acme/issue/ENG-123/fix-login' };
      const state: TaskState = { ...sampleState(id), ticket };

      store.init(state);

      expect(store.load(id)).toEqual(state);
    });

    it('round-trips a parent', () => {
      const id = store.allocateId();
      const state: TaskState = { ...sampleState(id), parent: 'T-008' };

      store.init(state);

      expect(store.load(id)).toEqual(state);
    });

    it('rejects an invalid state without touching the file', () => {
      const id = store.allocateId();
      store.init(sampleState(id));

      expect(() => {
        store.save({ ...sampleState(id), status: 'bogus' as TaskState['status'] });
      }).toThrow();

      expect(store.load(id).status).toBe('ready');
    });

    it('save keeps the dependsOn on disk and returns the state it wrote', () => {
      const id = store.allocateId();
      const stale = sampleState(id);
      store.init(stale);

      store.editDependencies(edit => {
        edit.setDependsOn(id, ['T-008']);
      });

      const saved = store.save({ ...stale, stage: 'plan' });

      expect(saved).toEqual({ ...stale, stage: 'plan', dependsOn: ['T-008'] });
      expect(store.load(id)).toEqual(saved);
    });

    it.each([
      ['missing', undefined],
      ['unreadable', 'not: [valid'],
    ])('save writes the given dependsOn over a %s state.yaml', (_case, content) => {
      const id = store.allocateId();
      if (content !== undefined) {
        fs.writeFileSync(paths.stateFile(id), content);
      }

      store.save({ ...sampleState(id), dependsOn: ['T-008'] });

      expect(store.load(id).dependsOn).toEqual(['T-008']);
    });

    it('editDependencies reads every task sorted by id and changes nothing but dependsOn', () => {
      const first = sampleState(store.allocateId());
      const second = { ...sampleState(store.allocateId()), note: 'waiting' };
      store.init(second);
      store.init(first);

      const ids = store.editDependencies(edit => {
        edit.setDependsOn(second.id, [first.id]);

        return edit.tasks.map(task => task.id);
      });

      expect(ids).toEqual([first.id, second.id]);
      expect(store.load(second.id)).toEqual({ ...second, dependsOn: [first.id] });
      expect(store.load(first.id)).toEqual(first);
    });

    it('editDependencies works before any task exists', () => {
      expect(store.editDependencies(edit => edit.tasks)).toEqual([]);
    });

    it('settleDependencyWait decides on the task as on disk among every readable task, and writes the result', () => {
      const first = sampleState(store.allocateId());
      const second = sampleState(store.allocateId());
      store.init(first);
      store.init(second);
      fs.mkdirSync(paths.taskDir('T-009'));

      store.editDependencies(edit => {
        edit.setDependsOn(second.id, [first.id]);
      });

      const seen: unknown[] = [];

      const settled = store.settleDependencyWait(second.id, (task, tasks) => {
        seen.push(task.dependsOn, tasks);

        return { ...task, status: 'awaiting_tasks' };
      });

      const waiting = { ...second, dependsOn: [first.id] };
      expect(seen).toEqual([[first.id], [first, waiting]]);
      expect(settled).toEqual({ ...waiting, status: 'awaiting_tasks' });
      expect(store.load(second.id)).toEqual(settled);
    });

    it('settleDependencyWait leaves state.yaml alone when nothing changes', () => {
      const task = sampleState(store.allocateId());
      store.init(task);
      const before = store.contentSignature(task.id, []);

      expect(store.settleDependencyWait(task.id, same => same)).toEqual(task);
      expect(store.contentSignature(task.id, [])).toBe(before);
    });

    it('save waits for the process that holds the state lock', () => {
      const id = store.allocateId();
      store.init(sampleState(id));
      fs.writeFileSync(paths.stateLockFile, JSON.stringify({ pid: 4242, startedAt: NOW }));
      const waits: number[] = [];

      const waiting = new FileTaskStore(paths, new CountingEnv(), {
        isPidAlive: () => true,
        wait: ms => {
          waits.push(ms);
          fs.rmSync(paths.stateLockFile);
        },
      });

      waiting.save({ ...sampleState(id), stage: 'plan' });

      expect(waits).toEqual([5]);
      expect(store.load(id).stage).toBe('plan');
    });

    it('leaves no temp files behind', () => {
      const id = store.allocateId();

      store.init(sampleState(id));
      store.save({ ...sampleState(id), stage: 'plan' });

      expect(fs.readdirSync(paths.taskDir(id))).toEqual(['state.yaml']);
      expect(fs.readdirSync(paths.tasksDir)).toEqual([id]);
    });

    it('lists tasks sorted by id and skips unreadable folders', () => {
      for (const id of ['T-010', 'T-002', 'T-003']) {
        fs.mkdirSync(paths.taskDir(id), { recursive: true });
      }
      store.init(sampleState('T-010'));
      store.init(sampleState('T-002'));
      fs.writeFileSync(paths.stateFile('T-003'), 'not: [valid');

      expect(store.list().map(task => task.id)).toEqual(['T-002', 'T-010']);
    });

    it('throws a FactoryError for an unknown task', () => {
      expect(() => store.load('T-404')).toThrow('No task T-404');
    });
  });

  describe('contentSignature', () => {
    const signature = (id: string): string => store.contentSignature(id, ['gate.json']);

    it('stays the same while other files change', () => {
      const id = store.allocateId();
      store.init(sampleState(id));
      const before = signature(id);

      store.appendInbox(id, { type: 'pause', at: NOW });
      store.writeTaskFile(id, 'plan.md', '# plan');

      expect(signature(id)).toBe(before);
    });

    it('changes when the same state is saved again', () => {
      const id = store.allocateId();
      store.init(sampleState(id));
      const before = signature(id);

      store.save(sampleState(id));

      expect(signature(id)).not.toBe(before);
    });

    it('changes when a named file is added, and returns when it is removed', () => {
      const id = store.allocateId();
      store.init(sampleState(id));
      const without = signature(id);

      store.writeTaskFile(id, 'gate.json', '{}');
      expect(signature(id)).not.toBe(without);

      store.removeTaskFile(id, 'gate.json');
      expect(signature(id)).toBe(without);
    });
  });

  describe('inbox', () => {
    it('reads events from a cursor', () => {
      const id = store.allocateId();
      store.appendInbox(id, { type: 'pause', at: NOW });
      store.appendInbox(id, { type: 'message', text: 'hi', at: NOW });

      const all = store.readInbox(id, 0);
      const rest = store.readInbox(id, 1);

      expect(all).toEqual({
        events: [
          { type: 'pause', at: NOW },
          { type: 'message', text: 'hi', at: NOW },
        ],
        nextCursor: 2,
      });

      expect(rest.events).toEqual([{ type: 'message', text: 'hi', at: NOW }]);
    });

    it('skips malformed lines but advances the cursor past them', () => {
      const id = store.allocateId();
      fs.writeFileSync(paths.inboxFile(id), 'garbage\n{"type":"nope"}\n');
      store.appendInbox(id, { type: 'resume', at: NOW });

      expect(store.readInbox(id, 0)).toEqual({ events: [{ type: 'resume', at: NOW }], nextCursor: 3 });
    });

    it('does not consume a line that is still being written', () => {
      const id = store.allocateId();
      fs.writeFileSync(paths.inboxFile(id), '{"type":"stop","at":"x"}\n{"type":"pa');

      expect(store.readInbox(id, 0).nextCursor).toBe(1);
    });

    it('returns nothing when there is no inbox yet', () => {
      const id = store.allocateId();

      expect(store.readInbox(id, 0)).toEqual({ events: [], nextCursor: 0 });
    });
  });

  describe('driver lock', () => {
    it('is exclusive while the holder is alive', () => {
      const id = store.allocateId();

      const lock = store.acquireLock(id);

      expect(lock).toBeDefined();
      expect(store.acquireLock(id)).toBeUndefined();
      expect(store.isDriverAlive(id)).toBe(true);
    });

    it('records pid and start time', () => {
      const id = store.allocateId();

      store.acquireLock(id);

      expect(JSON.parse(fs.readFileSync(paths.lockFile(id), 'utf8'))).toEqual({ pid: process.pid, startedAt: NOW });
    });

    it('frees the lock on release', () => {
      const id = store.allocateId();

      store.acquireLock(id)?.release();

      expect(store.isDriverAlive(id)).toBe(false);
      expect(store.acquireLock(id)).toBeDefined();
    });

    it('steals a lock whose process is gone', () => {
      const id = store.allocateId();
      const pid = deadPid();
      fs.writeFileSync(paths.lockFile(id), JSON.stringify({ pid, startedAt: NOW }));

      expect(store.isDriverAlive(id)).toBe(false);
      expect(store.acquireLock(id)).toBeDefined();
      expect(JSON.parse(fs.readFileSync(paths.lockFile(id), 'utf8'))).toHaveProperty('pid', process.pid);
      expect(fs.readdirSync(paths.taskDir(id))).toEqual(['driver.lock']);
    });

    it.each([
      { name: 'a live lock', lock: { pid: process.pid, startedAt: NOW }, expected: { startedAt: NOW } },
      { name: 'a lock whose process is gone', lock: { pid: deadPid(), startedAt: NOW }, expected: undefined },
      { name: 'a lock it cannot parse yet', lock: 'half', expected: { startedAt: undefined } },
      { name: 'no lock', lock: undefined, expected: undefined },
    ])('names the start time of a live driver: $name', ({ lock, expected }) => {
      const id = store.allocateId();
      if (lock !== undefined) {
        fs.writeFileSync(paths.lockFile(id), typeof lock === 'string' ? lock : JSON.stringify(lock));
      }

      expect(store.liveDriver(id)).toEqual(expected);
    });

    it('uses the injected pid probe', () => {
      const id = store.allocateId();
      store.acquireLock(id);
      const blind = new FileTaskStore(paths, new CountingEnv(), { isPidAlive: () => false, pid: 4242 });

      expect(blind.isDriverAlive(id)).toBe(false);
      expect(blind.acquireLock(id)).toBeDefined();
    });

    it('release does not delete a lock another driver took over', () => {
      const id = store.allocateId();
      const first = store.acquireLock(id);
      const thief = new FileTaskStore(paths, new CountingEnv(), { isPidAlive: () => false, pid: 4242 });
      thief.acquireLock(id);

      first?.release();

      expect(JSON.parse(fs.readFileSync(paths.lockFile(id), 'utf8'))).toHaveProperty('pid', 4242);
    });
  });

  describe('acquireLockInFreeSlot', () => {
    it.each([
      { others: 0, expected: true },
      { others: 1, expected: true },
      { others: 2, expected: false },
    ])('with $others other live drivers and 2 slots -> $expected', ({ others, expected }) => {
      Array.from({ length: others }, () => store.acquireLock(store.allocateId()));
      const id = store.allocateId();

      const lock = store.acquireLockInFreeSlot(id, 2);

      expect(lock !== undefined).toBe(expected);
      expect(store.isDriverAlive(id)).toBe(expected);
    });

    it('counts no driver whose process is gone', () => {
      const dead = store.allocateId();
      fs.writeFileSync(paths.lockFile(dead), JSON.stringify({ pid: deadPid(), startedAt: NOW }));
      const id = store.allocateId();

      expect(store.acquireLockInFreeSlot(id, 1)).toBeDefined();
    });

    it('returns undefined while the task holds its own lock', () => {
      const id = store.allocateId();
      store.acquireLock(id);

      expect(store.acquireLockInFreeSlot(id, 2)).toBeUndefined();
    });
  });

  describe('brief lock', () => {
    it('is exclusive, frees on release and leaves the driver lock alone', () => {
      const id = store.allocateId();

      const lock = store.acquireBriefLock(id);

      expect(lock).toBeDefined();
      expect(store.acquireBriefLock(id)).toBeUndefined();
      expect(store.isBriefUpdateRunning(id)).toBe(true);
      expect(store.isDriverAlive(id)).toBe(false);
      expect(fs.readdirSync(paths.taskDir(id))).toEqual(['brief.lock']);

      lock?.release();
      expect(store.isBriefUpdateRunning(id)).toBe(false);
    });

    it('steals a lock whose process is gone', () => {
      const id = store.allocateId();
      fs.writeFileSync(paths.briefLockFile(id), JSON.stringify({ pid: deadPid(), startedAt: NOW }));

      expect(store.isBriefUpdateRunning(id)).toBe(false);
      expect(store.acquireBriefLock(id)).toBeDefined();
    });
  });

  describe('task files', () => {
    it('writes, reads and stats files, creating subfolders', () => {
      const id = store.allocateId();

      store.writeTaskFile(id, 'notes/plan.md', '# plan');

      expect(store.readTaskFile(id, 'notes/plan.md')).toBe('# plan');
      expect(store.taskFileMtime(id, 'notes/plan.md')).toBeInstanceOf(Date);
    });

    it('returns undefined for missing files', () => {
      const id = store.allocateId();

      expect(store.readTaskFile(id, 'missing.md')).toBeUndefined();
      expect(store.taskFileMtime(id, 'missing.md')).toBeUndefined();
    });

    it('lists top-level file names sorted by name, skipping subfolders', () => {
      const id = store.allocateId();
      store.writeTaskFile(id, 'plan.md', 'x');
      store.writeTaskFile(id, 'brief.md', 'x');
      store.writeTaskFile(id, 'notes/design.md', 'x');

      expect(store.listTaskFiles(id)).toEqual(['brief.md', 'plan.md']);
    });

    it('refuses names that escape the task folder', () => {
      const id = store.allocateId();

      expect(() => {
        store.writeTaskFile(id, '../escape.md', 'x');
      }).toThrow('inside the task folder');
    });

    it('removes a task file and ignores a missing one', () => {
      const id = store.allocateId();
      store.writeTaskFile(id, 'gate.json', '{}');

      store.removeTaskFile(id, 'gate.json');
      store.removeTaskFile(id, 'gate.json');

      expect(store.readTaskFile(id, 'gate.json')).toBeUndefined();
    });

    it('refuses to remove a file outside the task folder', () => {
      const id = store.allocateId();

      expect(() => {
        store.removeTaskFile(id, '../escape.md');
      }).toThrow('inside the task folder');
    });
  });

  describe('backdateTaskFile', () => {
    it('moves the modification time back to an earlier whole second and keeps the content', () => {
      const id = store.allocateId();
      const file = path.join(paths.taskDir(id), 'plan.md');
      fs.writeFileSync(file, '# Plan');
      fs.utimesSync(file, new Date('2026-01-01T00:00:05.004Z'), new Date('2026-01-01T00:00:05.004Z'));

      const backdated = store.backdateTaskFile(id, 'plan.md');

      expect(backdated).toEqual(new Date('2026-01-01T00:00:04.000Z'));
      expect(store.taskFileMtime(id, 'plan.md')).toEqual(backdated);
      expect(store.readTaskFile(id, 'plan.md')).toBe('# Plan');
    });

    it('returns undefined for a missing file and does not create it', () => {
      const id = store.allocateId();

      expect(store.backdateTaskFile(id, 'plan.md')).toBeUndefined();
      expect(store.listTaskFiles(id)).toEqual([]);
    });

    it('refuses a file outside the task folder', () => {
      const id = store.allocateId();

      expect(() => {
        store.backdateTaskFile(id, '../escape.md');
      }).toThrow('inside the task folder');
    });
  });

  describe('replaceFirstLine', () => {
    const CHANGE = { from: '# Old', to: '# New' };

    /** Writes brief.md with the given bytes and an old modification time, and returns its path. */
    function briefWith(id: string, content: Buffer | string): string {
      const file = path.join(paths.taskDir(id), 'brief.md');
      fs.writeFileSync(file, content);
      fs.utimesSync(file, new Date('2026-01-01T00:00:00.000Z'), new Date('2026-01-01T00:00:00.000Z'));

      return file;
    }

    it.each([
      ['a line feed', Buffer.from('# Old\n\nText\n'), Buffer.from('# New\n\nText\n')],
      ['CRLF', Buffer.from('# Old\r\n\r\nText\r\n'), Buffer.from('# New\r\n\r\nText\r\n')],
      ['the end of the file', Buffer.from('# Old'), Buffer.from('# New')],
      [
        'bytes that are not UTF-8',
        Buffer.concat([Buffer.from('# Old\n'), Buffer.from([0xff, 0xfe, 0x80])]),
        Buffer.concat([Buffer.from('# New\n'), Buffer.from([0xff, 0xfe, 0x80])]),
      ],
    ])('replaces a first line followed by %s and keeps every other byte and the mtime', (_name, before, after) => {
      const id = store.allocateId();
      const file = briefWith(id, before);
      const mtime = store.taskFileMtime(id, 'brief.md');

      store.replaceFirstLine(id, 'brief.md', CHANGE);

      expect(fs.readFileSync(file)).toEqual(after);
      expect(store.taskFileMtime(id, 'brief.md')).toEqual(mtime);
    });

    it.each([
      ['differs', '# Other\n# Old\n'],
      ['only starts with the old one', '# Older\n'],
      ['is empty', ''],
    ])('does not touch a file whose first line %s', (_name, content) => {
      const id = store.allocateId();
      briefWith(id, content);
      const before = store.contentSignature(id, ['brief.md']);

      store.replaceFirstLine(id, 'brief.md', CHANGE);

      expect(store.contentSignature(id, ['brief.md'])).toBe(before);
    });

    it('does not create a missing file', () => {
      const id = store.allocateId();

      store.replaceFirstLine(id, 'brief.md', CHANGE);

      expect(store.listTaskFiles(id)).toEqual([]);
    });

    it('refuses a file outside the task folder', () => {
      const id = store.allocateId();

      expect(() => {
        store.replaceFirstLine(id, '../escape.md', CHANGE);
      }).toThrow('inside the task folder');
    });
  });
});
