import { afterEach, describe, expect, it, vi } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';
import type { WorktreeChanges } from '../git/git-service.js';

import { GitError } from '../git/git-error.js';
import { agentRun, taskView } from '../testing/fake-factory-app.js';
import { ManualTimerScheduler } from '../testing/manual-timer-scheduler.js';
import { KEYS, TuiHarness, type TuiHarnessOptions } from '../testing/tui-harness.js';
import { CHANGES_REST_MS } from './dashboard/use-worktree-changes.js';

const LIST_CELL = { x: 10, y: 5 };
const RUN = agentRun('r1', { stage: 'plan', persona: 'planner', startedAt: '2026-01-01T11:00:00.000Z' });
const ENDED_RUN = { ...RUN, endedAt: '2026-01-01T11:10:00.000Z' };

interface HeldRead {
  readonly taskId: string;
  readonly resolve: (changes: WorktreeChanges | undefined) => void;
  readonly reject: (error: Error) => void;
}

/** Change-size reads that settle only when a test says so. */
class HeldReads {
  get taskIds(): string[] {
    return this.reads.map(read => read.taskId);
  }

  private readonly reads: HeldRead[] = [];

  fail(index: number, error: Error): void {
    this.reads[index]?.reject(error);
  }

  /** Finishes the read at `index` (0 is the first one started). */
  finish(index: number, changes: WorktreeChanges | undefined): void {
    this.reads[index]?.resolve(changes);
  }

  start(taskId: string): Promise<WorktreeChanges | undefined> {
    return new Promise((resolve, reject) => this.reads.push({ taskId, resolve, reject }));
  }
}

async function waitForReads(reads: HeldReads, taskIds: readonly string[]): Promise<void> {
  await vi.waitFor(() => {
    expect(reads.taskIds).toEqual(taskIds);
  });
}

async function waitForRestTimer(timers: ManualTimerScheduler): Promise<void> {
  await vi.waitFor(() => {
    expect(timers.pendingCount).toBe(1);
  });
}

/** The dashboard with held reads and a virtual clock for the rest delay. */
class ChangeSizeFixture {
  readonly h: TuiHarness;
  readonly reads = new HeldReads();
  readonly timers = new ManualTimerScheduler();

  constructor(views: TaskView[], appProps: TuiHarnessOptions['appProps']) {
    this.h = TuiHarness.create(views, { appProps: { timers: this.timers, ...appProps } });
    this.h.app.worktreeChanges.mockImplementation(taskId => this.reads.start(taskId));
  }

  changesRow(): string | undefined {
    return /│ changes +(.*?) *│/.exec(this.h.frame())?.[1];
  }

  /** Keeps the selection still until the rest delay is over. */
  async rest(): Promise<void> {
    await waitForRestTimer(this.timers);
    this.timers.advance(CHANGES_REST_MS);
  }

  async start(): Promise<void> {
    await this.h.start();
    await waitForRestTimer(this.timers);
  }

  async waitForChanges(text: string): Promise<void> {
    await this.h.waitFor(() => this.changesRow() === text);
  }
}

const harnesses: TuiHarness[] = [];

afterEach(() => {
  harnesses.splice(0).forEach(h => {
    h.dispose();
  });
});

function running(id: string, stage = 'plan'): TaskView {
  return taskView(id, { status: 'running', stage, runs: [RUN] });
}

function insertions(count: number): WorktreeChanges {
  return { committed: [{ path: 'a.ts', insertions: count, deletions: 0 }], uncommitted: [] };
}

const FOUR_TASKS = [running('T-001'), running('T-002', 'design'), running('T-003'), running('T-004')];

async function started(
  views: TaskView[] = FOUR_TASKS,
  appProps: TuiHarnessOptions['appProps'] = {}
): Promise<ChangeSizeFixture> {
  const fixture = new ChangeSizeFixture(views, appProps);
  harnesses.push(fixture.h);
  await fixture.start();

  return fixture;
}

/** Started, with the first task's size read and shown. */
async function startedWithSize(
  views?: TaskView[],
  appProps?: TuiHarnessOptions['appProps']
): Promise<ChangeSizeFixture> {
  const fixture = await started(views, appProps);
  await fixture.rest();
  fixture.reads.finish(0, insertions(5));
  await fixture.waitForChanges('1 file +5 -0');

  return fixture;
}

describe('change size of the selected task', () => {
  it('starts no read in the key or wheel event that selects a task, nor in the render it causes', async () => {
    const { h, reads } = await started();

    await h.press('j');
    await h.wheel('down', LIST_CELL);

    await vi.waitFor(() => {
      expect(h.selectedTaskId()).toBe('T-003');
    });

    expect(reads.taskIds).toEqual([]);
  });

  it('moves the highlight and the pane while a read never finishes', async () => {
    const fixture = await started();
    await fixture.rest();

    await fixture.h.press('j');

    await fixture.h.waitFor(frame => frame.includes('design  -  running'));
    expect(fixture.reads.taskIds).toEqual(['T-001']);
    expect(fixture.h.selectedTaskId()).toBe('T-002');
    expect(fixture.changesRow()).toBe('-');
  });

  it('fills in the size when the read finishes, committed apart from uncommitted', async () => {
    const fixture = await started();
    await fixture.rest();

    fixture.reads.finish(0, {
      committed: [{ path: 'a.ts', insertions: 10, deletions: 2 }],
      uncommitted: [{ path: 'b.ts', insertions: 1, deletions: 0 }],
    });

    await fixture.waitForChanges('1 file +10 -2 (* 1 file +1 -0 uncommitted)');
    expect(fixture.changesRow()).toBe('1 file +10 -2 (* 1 file +1 -0 uncommitted)');
  });

  it('reads only the task the selection rests on', async () => {
    const fixture = await started();

    for (const key of ['j', 'j', 'j']) {
      fixture.timers.advance(CHANGES_REST_MS - 1);
      await fixture.h.press(key);
    }
    await fixture.rest();
    fixture.timers.advance(CHANGES_REST_MS);

    expect(fixture.reads.taskIds).toEqual(['T-004']);
  });

  it('shows a size read before at once on reselection, then refreshes it', async () => {
    const fixture = await startedWithSize();

    await fixture.h.press('j', 'k');
    await fixture.waitForChanges('1 file +5 -0');
    expect(fixture.reads.taskIds).toEqual(['T-001']);

    await fixture.rest();
    expect(fixture.reads.taskIds).toEqual(['T-001', 'T-001']);
    expect(fixture.changesRow()).toBe('1 file +5 -0');

    fixture.reads.finish(1, insertions(6));
    await fixture.waitForChanges('1 file +6 -0');
  });

  it('keeps a size that arrives after the selection moved on for its own task', async () => {
    const fixture = await started();
    await fixture.rest();
    await fixture.h.press('j');

    fixture.reads.finish(0, insertions(5));
    await fixture.h.press('i', 'i');
    expect(fixture.h.selectedTaskId()).toBe('T-002');
    expect(fixture.changesRow()).toBe('-');

    await fixture.h.press('k');
    await fixture.waitForChanges('1 file +5 -0');
    expect(fixture.reads.taskIds).toEqual(['T-001']);
  });

  it('reads again on u and when a run ends, and not on other renders or reloads', async () => {
    const fixture = await startedWithSize([running('T-001')], { pollMs: 20 });

    await fixture.h.press('i', 'i');
    await fixture.h.waitForReload();
    fixture.timers.advance(CHANGES_REST_MS);
    expect(fixture.reads.taskIds).toEqual(['T-001']);

    await fixture.h.press('u');
    await waitForReads(fixture.reads, ['T-001', 'T-001']);
    expect(fixture.changesRow()).toBe('1 file +5 -0');

    fixture.h.app.replaceView(taskView('T-001', { status: 'running', runs: [ENDED_RUN] }));
    await waitForReads(fixture.reads, ['T-001', 'T-001', 'T-001']);
    expect(fixture.changesRow()).toBe('1 file +5 -0');
  });

  it.each([
    { name: 'W removes its worktree', keys: ['W'] },
    { name: 'x cancels it', keys: ['x', 'x'] },
    { name: 'enter opens it', keys: [KEYS.enter] },
    { name: 'a opens it to approve a gate', keys: ['a'] },
  ])('reads again at once when $name', async ({ keys }) => {
    const fixture = await startedWithSize([taskView('T-001', { status: 'awaiting_gate', runs: [RUN] })]);

    await fixture.h.press(...keys);

    await vi.waitFor(() => {
      expect(fixture.reads.taskIds).toEqual(['T-001', 'T-001']);
    });
  });

  it('keeps the newer size when an older read of the same task finishes last', async () => {
    const fixture = await started();
    await fixture.rest();
    await fixture.h.press('u');
    await waitForReads(fixture.reads, ['T-001', 'T-001']);

    fixture.reads.finish(1, insertions(6));
    await fixture.waitForChanges('1 file +6 -0');
    fixture.reads.finish(0, insertions(5));
    await fixture.h.press('i', 'i');

    expect(fixture.changesRow()).toBe('1 file +6 -0');
  });

  it.each([
    [
      'a failed git read',
      (reads: HeldReads) => {
        reads.fail(1, new GitError(['diff'], 'bad'));
      },
    ],
    [
      'a missing worktree',
      (reads: HeldReads) => {
        reads.finish(1, undefined);
      },
    ],
  ])('shows - after %s and retries only when asked', async (_name, settle) => {
    const fixture = await startedWithSize();
    await fixture.h.press('u');
    await waitForReads(fixture.reads, ['T-001', 'T-001']);

    settle(fixture.reads);
    await fixture.waitForChanges('-');
    await fixture.h.press('i', 'i');
    fixture.timers.advance(CHANGES_REST_MS);
    expect(fixture.reads.taskIds).toEqual(['T-001', 'T-001']);

    await fixture.h.press('u');
    await waitForReads(fixture.reads, ['T-001', 'T-001', 'T-001']);
  });

  it('shows an error that is not a factory error on the status line', async () => {
    const fixture = await started();
    await fixture.rest();

    fixture.reads.fail(0, new Error('no space left on device'));

    await fixture.h.waitFor(frame => frame.includes('no space left on device'));
    expect(fixture.changesRow()).toBe('-');
  });

  it('starts no read after the TUI closed', async () => {
    const { h, timers, reads } = await started();

    h.dispose();
    timers.advance(CHANGES_REST_MS);

    expect(reads.taskIds).toEqual([]);
  });
});
