import fs from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

import type { PullRequestState } from '../../github/pull-request-service.js';
import type { RunRequest } from '../../runners/runner.js';
import type { PersonaInput } from '../../testing/temp-repo.js';

import { type TaskState, TaskStatusSchema } from '../../tasks/task-state.js';
import { AcquireHookStore } from '../../testing/acquire-hook-store.js';
import { anyString } from '../../testing/asymmetric-matchers.js';
import { BriefFixture } from '../../testing/brief-fixture.js';
import { GhDriverHarness } from '../../testing/gh-driver-harness.js';
import { ManualTimerScheduler } from '../../testing/manual-timer-scheduler.js';
import { SettableClockEnv } from '../../testing/settable-clock-env.js';
import { FactoryError } from '../errors.js';
import { TaskRenamer } from './task-renamer.js';

const BUILD_STAGE = { name: 'build', description: 'Build', persona: 'builder' };
const BUILDER: PersonaInput = { name: 'builder', description: 'Builds', prompt: 'You build.' };

const WAIT_FOR_NEW_TITLE =
  'for i in $(seq 100); do grep -q "^title: New title$" "$FAC_TASK_DIR/state.yaml" && exit 0; sleep 0.1; done; exit 1';

const LONG_AGO = Date.parse('2026-01-01T00:00:00.000Z');

/** A GhDriverHarness with readers for what rename leaves behind. */
class RenameFixture extends GhDriverHarness {
  prEditCalls(): string[] {
    return this.gh.calls().filter(call => call.startsWith('pr edit'));
  }

  /** A ScriptedTurn `during` that renames the task while the agent runs. */
  renameDuringRun(taskId: string, title: string): (request: RunRequest) => Promise<void> {
    return async request => {
      const renaming = this.h.app.rename(taskId, title);
      request.channel.control();
      await renaming;
    };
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

    f.h.store.editDependencies(edit => {
      edit.setDependsOn(task.id, [first.id]);
    });

    const queued = f.save(task.id, { hold: { source: 'cli', reason: 'waits for design' } });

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
            await f.renameDuringRun(task.id, 'New title')(request);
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
      turns: [{ text: 'Built.', during: f.renameDuringRun(task.id, 'New title') }],
    });

    await f.h.drive(task.id);

    expect(f.h.taskFile(task.id, 'title.txt')).toBe('New title');
  });

  it('keeps the last title when two renames wait for the same driver', async () => {
    const f = new RenameFixture();
    const task = f.h.newTask();
    const lock = f.h.lock(task.id);

    const renames = [f.h.app.rename(task.id, 'One'), f.h.app.rename(task.id, 'Two')];
    lock.release();
    await Promise.all(renames);

    expect(f.h.task(task.id).title).toBe('Two');
    expect(f.brief(task.id)).toMatch(/^# Two\n/);
  });

  it('starts a driver for an approve that arrived while it held the lock', async () => {
    const f = new RenameFixture({ store: (paths, env) => new AcquireHookStore(paths, env) });
    const task = f.h.newTask();
    f.save(task.id, { status: 'awaiting_gate' });

    AcquireHookStore.of(f.h.store).onFirstAcquire(() => {
      f.h.app.approve(task.id, 'cli');
      expect(f.h.starter.started).toEqual([]);
    });

    await f.h.app.rename(task.id, 'New title');

    expect(f.h.starter.started).toEqual([task.id]);
    expect(f.h.task(task.id)).toMatchObject({ status: 'awaiting_gate', title: 'New title' });
  });
});

describe('FactoryApp.rename and a message for the brief agent', () => {
  it('rename after a brief message starts no driver', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    f.h.append(task.id, { type: 'message', text: 'Support SSO too.', at: f.h.at() });

    await f.h.app.rename(task.id, 'New title');

    expect(f.h.task(task.id)).toMatchObject({ status: 'ready', title: 'New title', inboxCursor: 0 });
    expect(f.h.starter.started).toEqual([]);
  });

  it('starts a driver for a message to a task that left the queue', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    f.save(task.id, { status: 'blocked' });
    f.h.append(task.id, { type: 'message', text: 'Support SSO too.', at: f.h.at() });

    await f.h.app.rename(task.id, 'New title');

    expect(f.h.starter.started).toEqual([task.id]);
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
    const f = new RenameFixture({ personas: [{ ...BUILDER, writes: ['brief.md'] }] });
    const task = f.h.newTask();
    fs.utimesSync(`${f.h.repo.paths.taskDir(task.id)}/brief.md`, new Date(LONG_AGO), new Date(LONG_AGO));

    f.h.runner.enqueue({
      turns: [{ text: 'Built.', during: f.renameDuringRun(task.id, 'New title') }],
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
    f.h.repo.addBareOrigin();
    const task = f.h.newTask();

    const report = await f.h.app.rename(task.id, 'New title');

    expect(f.prEditCalls()).toEqual([]);
    expect(report).toEqual({ taskId: task.id, title: 'New title' });
  });

  it('reports a failed lookup without a number', async () => {
    const f = new RenameFixture({ gh: { prNumber: 23, failPrView: true } });
    f.h.repo.addBareOrigin();
    const task = f.h.newTask();

    const report = await f.h.app.rename(task.id, 'New title');

    expect(report.pullRequest).toStrictEqual({
      number: undefined,
      outcome: 'failed',
      reason: `gh pr view ${task.branch} failed: could not view`,
    });

    expect(f.prEditCalls()).toEqual([]);
    expect(f.h.task(task.id).title).toBe('New title');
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
      ensureDriver: id => {
        f.h.app.ensureDriver(id);
      },
    });

    const lock = f.h.lock(task.id);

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
