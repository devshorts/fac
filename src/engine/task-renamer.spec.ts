import fs from 'node:fs';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { PullRequestState } from '../github/pull-request-service.js';
import type { DriverLock } from '../tasks/task-store.js';
import type { PersonaInput, WorkflowInput } from '../testing/temp-repo.js';

import { GhPullRequestService } from '../github/gh-pull-request-service.js';
import { FileTaskStore } from '../tasks/file-task-store.js';
import { type TaskState, TaskStatusSchema } from '../tasks/task-state.js';
import { anyString } from '../testing/asymmetric-matchers.js';
import { DriverHarness, type DriverHarnessInput } from '../testing/driver-harness.js';
import { GhStub, type GhStubOptions } from '../testing/gh-stub.js';
import { ManualTimerScheduler } from '../testing/manual-timer-scheduler.js';
import { SettableClockEnv } from '../testing/settable-clock-env.js';
import { FactoryError } from './errors.js';
import { TaskRenamer } from './task-renamer.js';

const BUILD_STAGE = { name: 'build', description: 'Build', persona: 'builder' };
const BUILDER: PersonaInput = { name: 'builder', description: 'Builds', prompt: 'You build.' };

const WAIT_FOR_NEW_TITLE =
  'for i in $(seq 100); do grep -q "^title: New title$" "$FAC_TASK_DIR/state.yaml" && exit 0; sleep 0.1; done; exit 1';

const LONG_AGO = Date.parse('2026-01-01T00:00:00.000Z');

/** A FileTaskStore that runs a hook once, while the first driver lock it hands out is held. */
class AcquireHookStore extends FileTaskStore {
  private hook: (() => void) | undefined;

  override acquireLock(taskId: string): DriverLock | undefined {
    const lock = super.acquireLock(taskId);
    const hook = this.hook;
    if (lock !== undefined) {
      this.hook = undefined;
      hook?.();
    }

    return lock;
  }

  onFirstAcquire(hook: () => void): void {
    this.hook = hook;
  }
}

interface RenameFixtureOptions {
  gh?: GhStubOptions;
  workflow?: WorkflowInput;
  persona?: PersonaInput;
  store?: DriverHarnessInput['store'];
}

/** A DriverHarness whose gh is a GhStub; the running test removes both when it ends. */
class RenameFixture {
  readonly gh: GhStub;
  readonly h: DriverHarness;

  constructor(options: RenameFixtureOptions = {}) {
    this.gh = GhStub.create(options.gh);

    this.h = DriverHarness.create({
      workflow: options.workflow ?? { stages: [{ ...BUILD_STAGE, gate: 'human' }] },
      personas: [options.persona ?? BUILDER],
      store: options.store,
      pullRequests: launcher => new GhPullRequestService({ launcher, env: { PATH: this.gh.path() } }),
    });

    onTestFinished(() => {
      this.h.dispose();
      this.gh.remove();
    });
  }

  brief(taskId: string): string | undefined {
    return this.h.taskFile(taskId, 'brief.md');
  }

  lock(taskId: string): DriverLock {
    const lock = this.h.store.acquireLock(taskId);
    if (lock === undefined) {
      throw new Error(`could not lock ${taskId}`);
    }

    return lock;
  }

  prEditCalls(): string[] {
    return this.gh.calls().filter(call => call.startsWith('pr edit'));
  }

  save(taskId: string, patch: Partial<TaskState>): TaskState {
    const next = { ...this.h.task(taskId), ...patch };
    this.h.store.save(next);

    return next;
  }
}

describe('FactoryApp.rename', () => {
  it.each(TaskStatusSchema.options)('renames a %s task and changes nothing else', async status => {
    const f = new RenameFixture();
    const before = f.save(f.h.newTask().id, { status });

    const report = await f.h.app.rename(before.id, '  New title ');

    expect(report).toEqual({ taskId: before.id, title: 'New title' });
    expect(f.h.task(before.id)).toEqual({ ...before, title: 'New title', updatedAt: anyString() });
    expect(fs.existsSync(f.h.repo.paths.taskDir(before.id))).toBe(true);
    expect(f.h.worktreeExists(before)).toBe(true);
    expect(f.h.starter.started).toEqual([]);
  });

  it('does not start a queued task', async () => {
    const f = new RenameFixture();
    const first = f.h.newTask('First');
    const task = f.h.newTask('Second');
    const queued = f.save(task.id, { dependsOn: [first.id], hold: { source: 'cli', reason: 'waits for design' } });

    await f.h.app.rename(task.id, 'New title');

    const { queueRank, dependsOn, hold, runs } = f.h.task(task.id);

    expect({ queueRank, dependsOn, hold, runs }).toEqual({
      queueRank: queued.queueRank,
      dependsOn: [first.id],
      hold: { source: 'cli', reason: 'waits for design' },
      runs: [],
    });

    expect(queued.queueRank).toBeDefined();
    expect(f.h.starter.started).toEqual([]);
    expect(f.h.app.queue().map(entry => entry.view.task.title)).toEqual(['First', 'New title']);
  });

  it('shows the title while a command runs', async () => {
    const f = new RenameFixture({
      workflow: { stages: [{ name: 'wait', description: 'Wait', run: WAIT_FOR_NEW_TITLE }] },
    });

    const task = f.h.newTask();
    const driving = f.h.drive(task.id);

    await vi.waitFor(() => {
      expect(f.h.task(task.id).runs).toHaveLength(1);
    });

    await f.h.app.rename(task.id, 'New title');
    const rested = await driving;

    expect(rested).toMatchObject({ status: 'done', title: 'New title' });
    expect(rested.runs.map(run => run.exitCode)).toEqual([0]);
    expect(f.h.task(task.id).title).toBe('New title');
  });

  it('shows the title during an agent run and sends no message', async () => {
    const f = new RenameFixture();
    const task = f.h.newTask();
    const seen: TaskState[] = [];

    f.h.runner.enqueue({
      turns: [
        {
          text: 'Built.',
          during: async request => {
            const renaming = f.h.app.rename(task.id, 'New title');
            request.channel.control();
            await renaming;
            seen.push(f.h.task(task.id));
          },
        },
      ],
    });

    const rested = await f.h.drive(task.id);

    expect(seen.map(state => [state.title, state.runs[0]?.endedAt])).toEqual([['New title', undefined]]);
    expect(f.h.runner.runs.map(run => run.messages)).toEqual([[]]);
    expect(rested).toMatchObject({ status: 'awaiting_gate', title: 'New title' });
    expect(rested.runs).toHaveLength(1);
  });

  it('gives a later command the new FAC_TASK_TITLE', async () => {
    const printTitle = 'printf "%s" "$FAC_TASK_TITLE" > "$FAC_TASK_DIR/title.txt"';

    const f = new RenameFixture({
      workflow: { stages: [BUILD_STAGE, { name: 'print', description: 'Print', run: printTitle }] },
    });

    const task = f.h.newTask();

    f.h.runner.enqueue({
      turns: [
        {
          text: 'Built.',
          during: async request => {
            const renaming = f.h.app.rename(task.id, 'New title');
            request.channel.control();
            await renaming;
          },
        },
      ],
    });

    await f.h.drive(task.id);

    expect(f.h.taskFile(task.id, 'title.txt')).toBe('New title');
  });

  it('keeps the last title when two renames wait for the same driver', async () => {
    const f = new RenameFixture();
    const task = f.h.newTask();
    const lock = f.lock(task.id);

    const renames = [f.h.app.rename(task.id, 'One'), f.h.app.rename(task.id, 'Two')];
    lock.release();
    await Promise.all(renames);

    expect(f.h.task(task.id).title).toBe('Two');
    expect(f.brief(task.id)).toMatch(/^# Two\n/);
  });

  it('starts a driver for an approve that arrived while it held the lock', async () => {
    const stores: AcquireHookStore[] = [];

    const f = new RenameFixture({
      store: (paths, env) => {
        const store = new AcquireHookStore(paths, env);
        stores.push(store);

        return store;
      },
    });

    const task = f.h.newTask();
    f.save(task.id, { status: 'awaiting_gate' });

    stores[0]?.onFirstAcquire(() => {
      f.h.app.approve(task.id, 'cli');
      expect(f.h.starter.started).toEqual([]);
    });

    await f.h.app.rename(task.id, 'New title');

    expect(f.h.starter.started).toEqual([task.id]);
    expect(f.h.task(task.id)).toMatchObject({ status: 'awaiting_gate', title: 'New title' });
  });
});

describe('FactoryApp.rename and brief.md', () => {
  it('updates the brief heading', async () => {
    const f = new RenameFixture();
    const task = f.h.newTask('Add login');

    await f.h.app.rename(task.id, 'New title');

    expect(f.brief(task.id)).toBe('# New title\n\nLet users log in.');
  });

  it('leaves an edited heading alone', async () => {
    const f = new RenameFixture();
    const task = f.h.newTask('Add login');
    f.h.store.writeTaskFile(task.id, 'brief.md', '# Add login and logout\n\n# Add login\n');

    await f.h.app.rename(task.id, 'New title');

    expect(f.brief(task.id)).toBe('# Add login and logout\n\n# Add login\n');
  });

  it('a heading edit does not count as the agent writing brief.md', async () => {
    const f = new RenameFixture({ persona: { ...BUILDER, writes: ['brief.md'] } });
    const task = f.h.newTask();
    fs.utimesSync(`${f.h.repo.paths.taskDir(task.id)}/brief.md`, new Date(LONG_AGO), new Date(LONG_AGO));

    f.h.runner.enqueue({
      turns: [
        {
          text: 'Built.',
          during: async request => {
            const renaming = f.h.app.rename(task.id, 'New title');
            request.channel.control();
            await renaming;
          },
        },
      ],
    });

    const rested = await f.h.drive(task.id);

    expect(f.brief(task.id)).toMatch(/^# New title\n/);
    expect(rested).toMatchObject({ status: 'blocked', note: 'builder did not write brief.md' });
  });
});

describe('FactoryApp.rename and the pull request', () => {
  it('edits the open PR title', async () => {
    const f = new RenameFixture({ gh: { prNumber: 23 } });
    const task = f.h.newTask();

    const report = await f.h.app.rename(task.id, 'New title');

    expect(f.prEditCalls()).toEqual(['pr edit 23 --title New title']);
    expect(report.pullRequest).toEqual({ number: 23, outcome: 'renamed' });
  });

  it.each<[string, PullRequestState | undefined]>([
    ['there is no PR', undefined],
    ['the PR is closed', 'CLOSED'],
    ['the PR is merged', 'MERGED'],
  ])('edits nothing when %s', async (_name, prState) => {
    const f = new RenameFixture({ gh: prState === undefined ? {} : { prNumber: 23, prState } });
    const task = f.h.newTask();

    const report = await f.h.app.rename(task.id, 'New title');

    expect(f.prEditCalls()).toEqual([]);
    expect(report).toEqual({ taskId: task.id, title: 'New title' });
  });

  it('reports a failed edit and keeps the new title', async () => {
    const f = new RenameFixture({ gh: { prNumber: 23, failPrEdit: true } });
    const task = f.h.newTask();

    const report = await f.h.app.rename(task.id, 'New title');

    expect(report.pullRequest).toEqual({
      number: 23,
      outcome: 'failed',
      reason: 'gh pr edit 23 failed: could not edit',
    });

    expect(f.h.task(task.id).title).toBe('New title');
  });
});

describe('TaskRenamer', () => {
  it('gives up when the lock stays held for 60 s, and a rerun after the holder exits finishes', async () => {
    const f = new RenameFixture();
    const task = f.h.newTask('Add login');
    const clock = new SettableClockEnv(new Date(LONG_AGO));
    const timers = new ManualTimerScheduler();

    const renamer = new TaskRenamer({
      paths: f.h.repo.paths,
      store: f.h.store,
      pullRequests: f.h.pullRequests,
      env: clock,
      timers,
      driverStarter: f.h.starter,
    });

    const lock = f.lock(task.id);

    const renaming = renamer.rename(task.id, 'New title');
    clock.setNow(new Date(LONG_AGO + 60_000));
    timers.advance(100);

    await expect(renaming).rejects.toThrow(FactoryError);

    await expect(renaming).rejects.toThrow(
      'The driver of T-001 has not applied the new title within 60 s; run the same fac rename again.'
    );

    expect(f.h.task(task.id).title).toBe('Add login');

    lock.release();
    await renamer.rename(task.id, 'New title');

    expect(f.h.task(task.id).title).toBe('New title');
    expect(f.h.app.inboxEvents(task.id)).toHaveLength(1);
  });
});
