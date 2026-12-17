import { Text } from 'ink';
import { render } from 'ink-testing-library';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { TaskView } from '../../engine/engine-contracts.js';
import type { WorktreeChanges } from '../../git/git-service.js';
import type { TaskStatus } from '../../tasks/task-state.js';

import { taskView } from '../../testing/fake-factory-app.js';
import { ManualTimerScheduler } from '../../testing/manual-timer-scheduler.js';
import {
  CHANGES_POLL_MS,
  CHANGES_REST_MS,
  useWorktreeChanges,
  type WorktreeChangesOptions,
  type WorktreeChangesRead,
} from './use-worktree-changes.js';

function insertions(count: number, uncommittedFingerprint = 'f1'): WorktreeChanges {
  return { committed: [], uncommitted: [{ path: 'a.ts', insertions: count, deletions: 0 }], uncommittedFingerprint };
}

/** The hook in a component of its own, with a virtual clock. */
class HookFixture {
  readonly onError = vi.fn<(message: string) => void>();
  readonly read = vi.fn<(taskId: string) => Promise<WorktreeChanges | undefined>>(() => Promise.resolve(insertions(1)));
  readonly timers = new ManualTimerScheduler();
  /** What the hook returned, one entry per render. */
  readonly values: (undefined | WorktreeChangesRead)[] = [];
  private readonly app = { worktreeChanges: this.read };
  private instance: ReturnType<typeof render> | undefined;

  dispose(): void {
    this.instance?.unmount();
  }

  /** Passes `ms` of virtual time and lets the reads it starts settle. */
  async pass(ms: number): Promise<void> {
    this.timers.advance(ms);
    await settled();
  }

  async show(view: TaskView | undefined, refresh = 0): Promise<void> {
    const { app, timers, onError } = this;
    const node = <Probe options={{ app, view, refresh, timers, onError }} values={this.values} />;
    if (this.instance === undefined) {
      this.instance = render(node);
    } else {
      this.instance.rerender(node);
    }
    await settled();
  }
}

function Probe({ options, values }: { options: WorktreeChangesOptions; values: (undefined | WorktreeChangesRead)[] }) {
  values.push(useWorktreeChanges(options));

  return <Text>probe</Text>;
}

/** Event-loop turns enough for a resolved read, the render it causes and that render's effects. */
const SETTLE_TURNS = 5;

async function settled(): Promise<void> {
  for (let turn = 0; turn < SETTLE_TURNS; turn += 1) {
    await new Promise(resolve => setImmediate(resolve));
  }
}

function task(id: string, status: TaskStatus = 'running'): TaskView {
  return taskView(id, { status });
}

/** The hook on T-001 after its first read. */
async function firstRead(view: TaskView = task('T-001')): Promise<HookFixture> {
  const fixture = new HookFixture();

  onTestFinished(() => {
    fixture.dispose();
  });

  await fixture.show(view);
  await fixture.pass(CHANGES_REST_MS);
  expect(fixture.read).toHaveBeenCalledTimes(1);

  return fixture;
}

describe('useWorktreeChanges', () => {
  it('reads a running task again every interval', async () => {
    const fixture = await firstRead();
    fixture.read.mockResolvedValue(insertions(2));

    await fixture.pass(CHANGES_POLL_MS - 1);
    expect(fixture.read).toHaveBeenCalledTimes(1);

    await fixture.pass(1);
    expect(fixture.read).toHaveBeenCalledTimes(2);
    expect(fixture.values.at(-1)).toEqual({ kind: 'read', changes: insertions(2) });

    await fixture.pass(CHANGES_POLL_MS);
    expect(fixture.read).toHaveBeenCalledTimes(3);
  });

  it('returns the same object when a read finds no difference', async () => {
    const fixture = await firstRead();
    const before = fixture.values.at(-1);

    await fixture.pass(CHANGES_POLL_MS);
    await fixture.show(task('T-001'));

    expect(fixture.read).toHaveBeenCalledTimes(2);
    expect(before).toEqual({ kind: 'read', changes: insertions(1) });
    expect(fixture.values.at(-1)).toBe(before);
  });

  it('returns a new object when only the content of uncommitted files differs', async () => {
    const fixture = await firstRead();
    fixture.read.mockResolvedValue(insertions(1, 'f2'));

    await fixture.pass(CHANGES_POLL_MS);

    expect(fixture.values.at(-1)).toEqual({ kind: 'read', changes: insertions(1, 'f2') });
  });

  it('renders nothing for repeated reads without a difference', async () => {
    const fixture = await firstRead();
    await fixture.pass(CHANGES_POLL_MS);
    const renders = fixture.values.length;

    await fixture.pass(CHANGES_POLL_MS);
    await fixture.pass(CHANGES_POLL_MS);

    expect(fixture.read).toHaveBeenCalledTimes(4);
    expect(fixture.values).toHaveLength(renders);
  });

  it('starts no read while one is in flight', async () => {
    const fixture = await firstRead();
    let finish: (changes: WorktreeChanges) => void = () => undefined;

    fixture.read.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = resolve;
        })
    );

    await fixture.pass(CHANGES_POLL_MS);
    expect(fixture.read).toHaveBeenCalledTimes(2);

    await fixture.show(task('T-001'), 1);
    expect(fixture.read).toHaveBeenCalledTimes(3);
    await fixture.pass(CHANGES_POLL_MS);
    await fixture.pass(CHANGES_POLL_MS);
    expect(fixture.read).toHaveBeenCalledTimes(3);

    finish(insertions(1));
    await settled();
    await fixture.pass(CHANGES_POLL_MS);
    expect(fixture.read).toHaveBeenCalledTimes(4);
  });

  it.each<TaskStatus>(['ready', 'awaiting_gate', 'paused', 'blocked', 'done'])(
    'reads a task that is %s only once',
    async status => {
      const fixture = await firstRead(task('T-001', status));

      await fixture.pass(CHANGES_POLL_MS);

      expect(fixture.read).toHaveBeenCalledTimes(1);
      expect(fixture.timers.pendingCount).toBe(0);
    }
  );

  it('reads once more when the task stops running, then no more', async () => {
    const fixture = await firstRead();

    await fixture.show(task('T-001', 'paused'));
    await fixture.pass(CHANGES_POLL_MS);

    expect(fixture.read).toHaveBeenCalledTimes(2);
    expect(fixture.timers.pendingCount).toBe(0);
  });

  it('stops when nothing is selected', async () => {
    const fixture = await firstRead();

    await fixture.show(undefined);
    await fixture.pass(CHANGES_POLL_MS);

    expect(fixture.read).toHaveBeenCalledTimes(1);
    expect(fixture.timers.pendingCount).toBe(0);
  });

  it('polls only the newly selected task, also when the selection moves during a read', async () => {
    const fixture = await firstRead();
    let finish: (changes: WorktreeChanges) => void = () => undefined;

    fixture.read.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = resolve;
        })
    );

    await fixture.pass(CHANGES_POLL_MS);
    await fixture.show(task('T-002'));
    finish(insertions(1));
    await settled();

    await fixture.pass(CHANGES_REST_MS);
    await fixture.pass(CHANGES_POLL_MS);

    expect(fixture.read.mock.calls.map(([id]) => id)).toEqual(['T-001', 'T-001', 'T-002', 'T-002']);
  });

  it('reports an error that repeats on every poll once', async () => {
    const fixture = await firstRead();
    fixture.read.mockRejectedValue(new Error('no space left on device'));

    await fixture.pass(CHANGES_POLL_MS);
    await fixture.pass(CHANGES_POLL_MS);

    expect(fixture.read).toHaveBeenCalledTimes(3);
    expect(fixture.onError.mock.calls).toEqual([['no space left on device']]);
    expect(fixture.values.at(-1)).toEqual({ kind: 'failed' });
  });
});
