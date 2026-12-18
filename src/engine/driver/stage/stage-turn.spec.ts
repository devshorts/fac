import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { DriverLock } from '../../../tasks/task-store.js';

import { FactoryPaths } from '../../../paths/factory-paths.js';
import { processStartedAt } from '../../../process/process-start-time.js';
import { CountingIdEnv } from '../../../testing/counting-id-env.js';
import { ManualTimerScheduler } from '../../../testing/manual-timer-scheduler.js';
import { requiredValue } from '../../../testing/required-value.js';
import { StageTurn } from './stage-turn.js';

const STAGE = 'publish';
const RETRY_MS = 1000;

/** Tasks that take turns at one stage of a repo in a temp dir, over virtual time. */
class TurnTable {
  readonly onWait = vi.fn<(holder: string | undefined) => void>();

  readonly paths = new FactoryPaths(fs.mkdtempSync(path.join(os.tmpdir(), 'fac-stage-turn-')));
  private gaveUp = false;
  private readonly timers = new ManualTimerScheduler();
  private readonly turn = new StageTurn({ paths: this.paths, env: new CountingIdEnv(), timers: this.timers });

  constructor() {
    fs.mkdirSync(this.paths.tasksDir, { recursive: true });

    onTestFinished(() => {
      fs.rmSync(this.paths.repoRoot, { recursive: true, force: true });
    });
  }

  giveUp(): void {
    this.gaveUp = true;
  }

  holder(): unknown {
    return JSON.parse(fs.readFileSync(this.paths.turnLockFile(STAGE), 'utf8'));
  }

  /** Leaves a turn behind as another process would. */
  leaveTurn(owner: { pid: number; startedAt: string; taskId: string }): void {
    fs.writeFileSync(this.paths.turnLockFile(STAGE), JSON.stringify(owner));
  }

  /** Waits for `tries` failed tries in all, then passes the retry interval. */
  async retryAfter(tries: number): Promise<void> {
    await vi.waitUntil(() => this.timers.scheduledCount === tries);

    this.timers.advance(RETRY_MS);
  }

  take(taskId: string): Promise<DriverLock | undefined> {
    return this.turn.take({ stage: STAGE, taskId }, { giveUp: () => this.gaveUp, onWait: this.onWait });
  }
}

/** The pid of a child that has already exited. */
function exitedPid(): number {
  return spawnSync('true').pid;
}

describe('StageTurn', () => {
  it('gives a free turn at once and frees it on release', async () => {
    const table = new TurnTable();

    const turn = await table.take('T-001');

    expect(table.holder()).toMatchObject({ pid: process.pid, taskId: 'T-001' });
    expect(table.onWait).not.toHaveBeenCalled();
    turn?.release();
    expect(fs.readdirSync(table.paths.tasksDir)).toEqual([]);
  });

  it("takes over a dead holder's turn", async () => {
    const table = new TurnTable();
    table.leaveTurn({ pid: exitedPid(), startedAt: new CountingIdEnv().now().toISOString(), taskId: 'T-001' });

    expect(await table.take('T-002')).toBeDefined();
    expect(table.holder()).toMatchObject({ taskId: 'T-002' });
    expect(table.onWait).not.toHaveBeenCalled();
  });

  it('takes over a turn whose pid now belongs to a newer process', async () => {
    const table = new TurnTable();
    const started = requiredValue(processStartedAt(process.pid), 'start time');
    const beforeStart = new Date(started.getTime() - 1).toISOString();
    table.leaveTurn({ pid: process.pid, startedAt: beforeStart, taskId: 'T-001' });

    expect(await table.take('T-002')).toBeDefined();
    expect(table.holder()).toMatchObject({ taskId: 'T-002' });
  });

  it('names the holder once, and the next holder when it changes', async () => {
    const table = new TurnTable();
    const first = await table.take('T-001');
    const waiting = table.take('T-003');

    await table.retryAfter(1);
    await table.retryAfter(2);
    first?.release();
    const second = await table.take('T-002');
    await table.retryAfter(3);

    await vi.waitFor(() => {
      expect(table.onWait).toHaveBeenCalledTimes(2);
    });

    second?.release();
    await table.retryAfter(4);

    expect(await waiting).toBeDefined();
    expect(table.onWait.mock.calls).toEqual([['T-001'], ['T-002']]);
    expect(table.holder()).toMatchObject({ taskId: 'T-003' });
  });

  it('gives up while it waits and leaves the turn with its holder', async () => {
    const table = new TurnTable();
    await table.take('T-001');
    const waiting = table.take('T-002');

    table.giveUp();
    await table.retryAfter(1);

    expect(await waiting).toBeUndefined();
    expect(table.holder()).toMatchObject({ taskId: 'T-001' });
  });
});
