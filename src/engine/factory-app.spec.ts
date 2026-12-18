import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import type { RuntimeEnv } from '../env/runtime-env.js';
import type { FactoryPaths } from '../paths/factory-paths.js';
import type { RunRecord, TaskState } from '../tasks/task-state.js';
import type { TaskStore } from '../tasks/task-store.js';

import { processEnvironment } from '../env/process.environment.js';
import { newestFirst } from '../tasks/decision-log.js';
import { FileTaskStore } from '../tasks/file-task-store.js';
import { anyString } from '../testing/asymmetric-matchers.js';
import { BriefFixture } from '../testing/brief-fixture.js';
import { DriverHarness } from '../testing/driver-harness.js';
import { FORMATS_QUESTION, GateFixture, STORE_QUESTION } from '../testing/gate-fixture.js';
import { StackedTasks } from '../testing/stacked-tasks.js';
import { FactoryError } from './errors.js';
import { FactoryApp } from './factory-app.js';

const harnesses: DriverHarness[] = [];

interface HarnessOptions {
  baseBranch?: string;
  store?: (paths: FactoryPaths, env: RuntimeEnv) => TaskStore;
}

function harness(options: HarnessOptions = {}): DriverHarness {
  const created = DriverHarness.create({
    store: options.store,
    workflow: {
      branchPrefix: 'fac/',
      ...(options.baseBranch === undefined ? {} : { baseBranch: options.baseBranch }),
      stages: [
        { name: 'build', description: 'Build', persona: 'builder', gate: 'human' },
        { name: 'cleanup', description: 'Clean up', action: 'cleanup' },
      ],
    },
    personas: [{ name: 'builder', description: 'Builds', prompt: 'You build.' }],
  });

  harnesses.push(created);

  return created;
}

afterEach(async () => {
  await Promise.all(harnesses.splice(0).map(created => created.dispose()));
});

class FailingInitStore extends FileTaskStore {
  override init(): void {
    throw new Error('disk full');
  }
}

function setState(h: DriverHarness, taskId: string, patch: Partial<TaskState>): void {
  h.store.save({ ...h.task(taskId), ...patch });
}

function builderRun(stage: string): RunRecord {
  return {
    runId: 'run-1',
    stage,
    kind: 'persona',
    persona: 'builder',
    runner: 'claude',
    sessionId: 'session-1',
    startedAt: '2026-01-01T00:00:00.000Z',
    logPath: 'runs/run-1.jsonl',
  };
}

function inboxTypes(h: DriverHarness, taskId: string): string[] {
  return h.store.readInbox(taskId, 0).events.map(event => event.type);
}

describe('FactoryApp.newTask', () => {
  it('creates a branch, worktree, brief and ready state at the first stage', () => {
    const h = harness();

    const { task, started } = h.app.newTask({ title: 'Add Dark Mode: toggle!', brief: 'Users want it.', after: [] });

    expect(started).toBe(true);

    expect(task).toMatchObject({
      id: 'T-001',
      branch: 'fac/T-001-add-dark-mode-toggle',
      stage: 'build',
      status: 'ready',
    });

    expect(task.baseRef).toBe(h.repo.git('rev-parse', 'main'));
    expect(h.worktreeExists(task)).toBe(true);
    expect(h.taskFile(task.id, 'brief.md')).toBe('# Add Dark Mode: toggle!\n\nUsers want it.');
    expect(h.starter.started).toEqual(['T-001']);
  });

  it('rejects an empty title', () => {
    const h = harness();

    expect(() => h.app.newTask({ title: '  ', brief: '', after: [] })).toThrow(FactoryError);
  });

  it('leaves no task folder when the base branch does not exist', () => {
    const h = harness({ baseBranch: 'no-such-branch' });

    expect(() => h.newTask()).toThrow(FactoryError);

    expect(fs.existsSync(h.repo.paths.taskDir('T-001'))).toBe(false);
  });

  it('leaves no task folder and reports git when the branch already exists', () => {
    const h = harness();
    h.repo.git('branch', 'fac/T-001-add-login');

    expect(() => h.newTask()).toThrow(/already exists/);

    expect(fs.existsSync(h.repo.paths.taskDir('T-001'))).toBe(false);
    expect(h.repo.git('branch', '--list', 'fac/T-001-add-login')).not.toBe('');
  });

  it('removes the branch, worktree and task folder when a step after the worktree fails', () => {
    const h = harness({ store: (paths, env) => new FailingInitStore(paths, env) });

    expect(() => h.newTask()).toThrow(FactoryError);

    expect(fs.existsSync(h.repo.paths.taskDir('T-001'))).toBe(false);
    expect(fs.existsSync(h.repo.paths.absolute(h.repo.paths.relativeWorktree('T-001')))).toBe(false);
    expect(h.repo.git('branch', '--list', 'fac/T-001-add-login')).toBe('');
  });
});

describe('FactoryApp steering', () => {
  it('refuses approve when the task is not at a gate', () => {
    const h = harness();
    const task = h.newTask();

    expect(() => {
      h.app.approve(task.id, 'cli');
    }).toThrow(/Cannot approve T-001: it is ready \(allowed when awaiting_gate\)/);
  });

  it('appends inbox events and starts a driver', () => {
    const h = harness();
    const task = h.newTask();
    setState(h, task.id, { runs: [builderRun('build')] });

    h.app.say(task.id, 'use the v2 API');
    h.app.pause(task.id, { source: 'cli' });

    expect(h.store.readInbox(task.id, 0).events.map(event => event.type)).toEqual(['message', 'pause']);
    expect(h.starter.started).toEqual([task.id, task.id]);
  });

  it('toggles nothing on a paused task without a driver', () => {
    const h = harness();
    const task = h.newTask();
    setState(h, task.id, { status: 'paused' });

    expect(() => {
      h.app.pause(task.id, { source: 'cli' });
    }).toThrow(/Cannot pause T-001: it is paused/);

    expect(() => {
      h.app.stop(task.id);
    }).toThrow(/Cannot stop T-001: it is paused/);
  });

  it('pauses and stops a chat that runs on a resting task', () => {
    const h = harness();
    const task = h.newTask();
    setState(h, task.id, { status: 'blocked' });
    h.lock(task.id);

    h.app.pause(task.id, { source: 'tui' });
    h.app.stop(task.id);

    expect(inboxTypes(h, task.id)).toEqual(['pause', 'stop']);
  });

  it('refuses say when nothing would hear it', () => {
    const h = harness();
    const task = h.newTask();
    setState(h, task.id, { status: 'done', stage: 'cleanup', runs: [builderRun('build')] });

    expect(() => {
      h.app.say(task.id, 'hello');
    }).toThrow(/no agent session at stage cleanup.*fac resume T-001/);

    expect(inboxTypes(h, task.id)).toEqual([]);
  });

  it('refuses say on a cancelled task even when its stage has a session', () => {
    const h = harness();
    const task = h.newTask();
    setState(h, task.id, { status: 'cancelled', runs: [builderRun('build')] });

    expect(() => {
      h.app.say(task.id, 'hello');
    }).toThrow('Nothing would hear this: T-001 is cancelled.');

    expect(inboxTypes(h, task.id)).toEqual([]);
    expect(h.starter.started).toEqual([]);
  });

  it('refuses say at a gate with no session and no driver, and keeps the gate open', () => {
    const h = harness();
    const task = h.newTask();
    setState(h, task.id, { status: 'awaiting_gate' });

    expect(() => {
      h.app.say(task.id, 'hello');
    }).toThrow(/Nothing would hear this: T-001 is awaiting_gate .*fac reply T-001/);

    expect(h.task(task.id).status).toBe('awaiting_gate');
    expect(inboxTypes(h, task.id)).toEqual([]);
    expect(h.starter.started).toEqual([]);
  });

  it.each<{ name: string; state: Partial<TaskState>; driver: boolean; expected: boolean }>([
    {
      name: 'a gate whose stage has a session',
      state: { status: 'awaiting_gate', runs: [builderRun('build')] },
      driver: false,
      expected: true,
    },
    { name: 'a live driver and no session', state: { status: 'awaiting_gate' }, driver: true, expected: true },
    { name: 'a gate with neither', state: { status: 'awaiting_gate' }, driver: false, expected: false },
    {
      name: 'a cancelled task whose stage has a session',
      state: { status: 'cancelled', runs: [builderRun('build')] },
      driver: false,
      expected: false,
    },
    {
      name: 'a split task whose stage has a session',
      state: { status: 'split', runs: [builderRun('build')] },
      driver: false,
      expected: false,
    },
  ])('canTalk is $expected for $name', ({ state, driver, expected }) => {
    const h = harness();
    const task = h.newTask();
    setState(h, task.id, state);
    if (driver) {
      h.lock(task.id);
    }

    expect(h.app.getTask(task.id).canTalk).toBe(expected);
  });

  it('accepts say at a gate, with a stage session, or with a live driver', () => {
    const h = harness();
    const atGate = h.newTask('At gate');
    setState(h, atGate.id, { status: 'awaiting_gate', runs: [builderRun('build')] });
    const withSession = h.newTask('With session');
    setState(h, withSession.id, { status: 'blocked', runs: [builderRun('build')] });
    const withDriver = h.newTask('With driver');
    setState(h, withDriver.id, { status: 'blocked' });
    h.lock(withDriver.id);

    h.app.say(atGate.id, 'one');
    h.app.say(withSession.id, 'two');
    h.app.say(withDriver.id, 'three');

    expect([atGate, withSession, withDriver].map(task => inboxTypes(h, task.id))).toEqual([
      ['message'],
      ['message'],
      ['message'],
    ]);
  });

  it('starts a task created without a driver on resume', () => {
    const h = harness();
    const task = h.newTask();

    h.app.resume(task.id);

    expect(h.starter.started).toEqual([task.id]);
    expect(inboxTypes(h, task.id)).toEqual([]);
  });

  it('restarts the driver of a running task whose driver died', () => {
    const h = harness();
    const task = h.newTask();
    setState(h, task.id, { status: 'running' });

    h.app.resume(task.id);

    expect(h.starter.started).toEqual([task.id]);
  });

  it('refuses to resume a running task whose driver is alive', () => {
    const h = harness();
    const task = h.newTask();
    setState(h, task.id, { status: 'running' });
    h.lock(task.id);

    expect(() => {
      h.app.resume(task.id);
    }).toThrow(/T-001 is already running/);
  });

  it('refuses to resume a ready task whose driver is running', () => {
    const h = harness();
    const task = h.newTask();
    h.lock(task.id);

    expect(() => {
      h.app.resume(task.id);
    }).toThrow(/T-001 is already running/);
  });

  it('lists tasks with gate and needs-you flags', async () => {
    const h = harness();
    const task = h.newTask();
    h.runner.enqueue({ turns: [{ text: 'Built.' }] });
    await h.drive(task.id);

    const [view] = h.app.listTasks();

    expect(view).toMatchObject({ needsYou: true, gate: 'human', driverAlive: false, stale: false });

    expect(h.app.resumeTarget(task.id)).toEqual({
      argv: ['fake-agent', '--resume', 'fake-session-1', '--name', 'fac T-001 build (builder)'],
      cwd: h.repo.paths.absolute(task.worktree),
      sessionName: 'fac T-001 build (builder)',
    });
  });

  it('opens a session on the model its persona runs on', async () => {
    const created = DriverHarness.create({
      workflow: {
        branchPrefix: 'fac/',
        stages: [{ name: 'build', description: 'Build', persona: 'builder', gate: 'human' }],
      },
      personas: [{ name: 'builder', description: 'Builds', prompt: 'You build.', model: 'qwen3-coder:30b' }],
    });

    harnesses.push(created);
    const task = created.newTask();
    created.runner.enqueue({ turns: [{ text: 'Built.' }] });
    await created.drive(task.id);

    expect(created.app.resumeTarget(task.id)?.argv).toEqual(expect.arrayContaining(['--model', 'qwen3-coder:30b']));
  });
});

describe('FactoryApp.resume --from', () => {
  function lanesHarness(): DriverHarness {
    const created = DriverHarness.create({
      workflow: {
        stages: [
          { name: 'build', description: 'Build', persona: 'builder' },
          { name: 'review', description: 'Review', persona: 'reviewer', sizes: ['large'] },
          { name: 'pr', description: 'Open PR', run: 'true', onFail: 'build', maxLoops: 1 },
        ],
      },
      personas: [
        { name: 'builder', description: 'Builds', prompt: 'You build.' },
        { name: 'reviewer', description: 'Reviews', prompt: 'You review.' },
      ],
    });

    harnesses.push(created);

    return created;
  }

  function blockedTask(h: DriverHarness, patch: Partial<TaskState> = {}): TaskState {
    const task = h.newTask();
    setState(h, task.id, { stage: 'build', status: 'blocked', ...patch });

    return h.task(task.id);
  }

  it('appends a resume event with from and starts the driver', () => {
    const h = lanesHarness();
    const task = blockedTask(h, { stage: 'pr' });

    h.app.resume(task.id, { from: 'build' });

    expect(h.store.readInbox(task.id, 0).events).toEqual([{ type: 'resume', from: 'build', at: anyString() }]);
    expect(h.starter.started).toEqual([task.id]);
  });

  it('resumes from the current stage', () => {
    const h = lanesHarness();
    const task = blockedTask(h, { stage: 'pr' });

    h.app.resume(task.id, { from: 'pr' });

    expect(h.store.readInbox(task.id, 0).events).toEqual([{ type: 'resume', from: 'pr', at: anyString() }]);
  });

  it.each([
    { name: 'an unknown stage', patch: { stage: 'pr' }, from: 'nope', error: /Stage "nope" is not in the workflow/ },
    { name: 'a later stage', patch: { stage: 'build' }, from: 'pr', error: /comes after the current stage/ },
    {
      name: 'a stage the size skips',
      patch: { stage: 'pr', size: { value: 'small', source: 'given' } },
      from: 'review',
      error: /size small/,
    },
  ] satisfies Array<{ name: string; patch: Partial<TaskState>; from: string; error: RegExp }>)(
    'refuses $name and writes nothing',
    ({ patch, from, error }) => {
      const h = lanesHarness();
      const task = blockedTask(h, patch);

      expect(() => {
        h.app.resume(task.id, { from });
      }).toThrow(error);

      expect(inboxTypes(h, task.id)).toEqual([]);
      expect(h.starter.started).toEqual([]);
    }
  );

  it('refuses a blocked task with a running driver', () => {
    const h = lanesHarness();
    const task = blockedTask(h, { stage: 'pr' });
    h.lock(task.id);

    expect(() => {
      h.app.resume(task.id, { from: 'build' });
    }).toThrow(/T-001 has a running driver/);

    expect(inboxTypes(h, task.id)).toEqual([]);
  });

  it('refuses a running task before checking its driver', () => {
    const h = lanesHarness();
    const task = blockedTask(h, { stage: 'pr', status: 'running' });
    h.lock(task.id);

    expect(() => {
      h.app.resume(task.id, { from: 'build' });
    }).toThrow(/Cannot resume/);

    expect(inboxTypes(h, task.id)).toEqual([]);
  });

  it.each(['ready', 'awaiting_gate', 'done'] as const)('refuses a %s task', status => {
    const h = lanesHarness();
    const task = blockedTask(h, { stage: 'pr', status });

    expect(() => {
      h.app.resume(task.id, { from: 'build' });
    }).toThrow(/Cannot resume/);

    expect(inboxTypes(h, task.id)).toEqual([]);
  });
});

describe('FactoryApp.resume with text', () => {
  function stoppedTask(status: TaskState['status']): { h: DriverHarness; id: string } {
    const h = harness();
    const { id } = h.newTask();
    setState(h, id, { status });

    return { h, id };
  }

  it.each(['paused', 'blocked', 'failed'] as const)('sends the trimmed text with the resume of a %s task', status => {
    const { h, id } = stoppedTask(status);

    h.app.resume(id, { text: '  Use Redis.\n' });

    expect(h.store.readInbox(id, 0).events).toEqual([{ type: 'resume', text: 'Use Redis.', at: anyString() }]);
    expect(h.starter.started).toEqual([id]);
  });

  it('sends the text with a resume from a stage', () => {
    const { h, id } = stoppedTask('blocked');
    const from = h.task(id).stage;

    h.app.resume(id, { from, text: 'Use Redis.' });

    expect(h.store.readInbox(id, 0).events).toEqual([{ type: 'resume', from, text: 'Use Redis.', at: anyString() }]);
  });

  it.each([
    { name: 'blank text', status: 'paused', text: ' \n', error: /Nothing to say/ },
    { name: 'text for a running task', status: 'running', text: 'Use Redis.', error: /Cannot resume/ },
    { name: 'text for a ready task', status: 'ready', text: 'Use Redis.', error: /Cannot resume/ },
  ] as const)('refuses $name and writes nothing', ({ status, text, error }) => {
    const { h, id } = stoppedTask(status);

    expect(() => {
      h.app.resume(id, { text });
    }).toThrow(error);

    expect(inboxTypes(h, id)).toEqual([]);
    expect(h.starter.started).toEqual([]);
  });
});

describe('FactoryApp.reply at a path hold', () => {
  it('refuses when the held stage has no onFail, because nothing would act on the text', () => {
    const h = harness();
    const task = h.newTask();
    setState(h, task.id, { status: 'awaiting_gate', pathHold: { files: ['migrations/001.sql'] } });

    expect(() => {
      h.app.reply(task.id, 'Drop the migration.', 'cli');
    }).toThrow(/T-001: .*"build" has no onFail.*fac approve T-001/);

    expect(h.app.inboxEvents(task.id)).toEqual([]);
  });
});

describe('FactoryApp conversation reads', () => {
  it('returns every inbox event, including those the driver consumed', async () => {
    const h = harness();
    const task = h.newTask();
    h.runner.enqueue({ turns: [{ text: 'Built.' }] });
    await h.drive(task.id);
    h.app.reply(task.id, 'Use the cache.', 'cli');

    expect(h.app.inboxEvents(task.id).map(event => event.type)).toEqual(['reply']);
  });

  it('gives a chat parser for agent runs and none for command runs', async () => {
    const h = harness();
    const task = h.newTask();
    h.runner.enqueue({ turns: [{ text: 'Built.' }] });
    await h.drive(task.id);
    const [run] = h.task(task.id).runs;
    if (run === undefined) {
      throw new Error('no run');
    }
    const parser = h.app.chatParser(run);

    parser?.add(JSON.stringify({ text: 'Built.' }));

    expect(parser?.items()).toEqual([{ kind: 'text', text: 'Built.' }]);
    expect(h.app.chatParser({ ...run, runner: undefined })).toBeUndefined();
  });
});

describe('FactoryApp.clean', () => {
  it('refuses a dirty worktree unless forced', () => {
    const h = harness();
    const task = h.newTask();
    fs.writeFileSync(path.join(h.repo.paths.absolute(task.worktree), 'wip.txt'), 'wip');

    expect(() => {
      h.app.clean(task.id, { force: false });
    }).toThrow(/uncommitted changes/);

    h.app.clean(task.id, { force: true });

    expect(h.worktreeExists(task)).toBe(false);
  });
});

describe('FactoryApp.say to a queued task', () => {
  it('sends the message to the brief agent and starts no driver', () => {
    const f = new BriefFixture();
    const task = f.queued();

    expect(f.h.app.say(task.id, 'Support SSO too.')).toBe('brief');

    expect(f.h.app.inboxEvents(task.id)).toEqual([{ type: 'message', text: 'Support SSO too.', at: anyString() }]);
    expect(f.h.starter).toMatchObject({ started: [], briefUpdates: [task.id] });
  });

  it('names the missing persona file, sends nothing and leaves the task able to start', () => {
    const f = new BriefFixture({ personas: [BriefFixture.sketcher] });
    const task = f.queued();

    expect(() => f.h.app.say(task.id, 'Support SSO too.')).toThrow(
      new FactoryError(
        '.factory/personas/brief-editor.yaml is missing; it defines the agent that updates briefs. Run `fac init` ' +
          'to add the shipped personas, or set briefPersona in .factory/factory.yaml to a persona you have.'
      )
    );

    expect(f.h.app.inboxEvents(task.id)).toEqual([]);
    expect(f.h.app.setHold(task.id, undefined)).toEqual([task.id]);
  });

  it('runs the persona that briefPersona names', async () => {
    const f = new BriefFixture({ briefPersona: 'sketcher' });
    const task = f.queued();
    f.h.runner.enqueue(BriefFixture.answer('Done.'));

    await f.talk(task.id, 'Support SSO too.');

    expect(f.chat(task.id).runs).toMatchObject([{ persona: 'sketcher' }]);
  });

  it('refuses a queued onboard task', () => {
    const f = new BriefFixture();
    const task = f.queued();
    f.save(task.id, { kind: 'onboard' });

    expect(() => f.h.app.say(task.id, 'Support SSO too.')).toThrow(/^Nothing would hear this: T-001 is ready/);

    expect(f.h.app.inboxEvents(task.id)).toEqual([]);
  });
});

describe('FactoryApp and a running brief update', () => {
  it('tells it apart from a live driver', () => {
    const f = new BriefFixture();
    const [updated, driven] = [f.queued('Updated'), f.queued('Driven')];
    f.h.app.say(updated.id, 'Support SSO too.');
    f.lockBrief(updated.id);
    f.h.lock(driven.id);

    const views = f.h.app.listTasks();

    expect(views.map(view => [view.driverAlive, view.briefChat?.status])).toEqual([
      [false, 'updating'],
      [true, undefined],
    ]);
  });

  it('keeps the worktree', () => {
    const f = new BriefFixture();
    const task = f.queued();
    f.lockBrief(task.id);

    expect(() => {
      f.h.app.clean(task.id, { force: true });
    }).toThrow('An agent is updating the brief of T-001; wait for it to finish.');

    expect(f.h.worktreeExists(task)).toBe(true);
  });
});

describe('FactoryApp.worktreeChanges', () => {
  it('splits the worktree changes against the base branch into committed and uncommitted', async () => {
    const h = harness();
    const task = h.newTask();
    h.commitInWorktree(task, { files: { 'done.txt': 'one\ntwo\n' }, message: 'work' });
    fs.writeFileSync(path.join(h.worktreePath(task), 'wip.txt'), 'wip\n');

    expect(await h.app.worktreeChanges(task.id)).toMatchObject({
      committed: [{ path: 'done.txt', insertions: 2, deletions: 0 }],
      uncommitted: [{ path: 'wip.txt', insertions: 1, deletions: 0 }],
    });
  });

  it('reports no committed files after the branch moved past the local base', async () => {
    const h = harness();
    h.repo.addBareOrigin();
    const task = h.newTask();
    h.repo.advanceOriginMain({ files: { 'other.txt': 'other task\n' }, message: 'other task' });
    h.runner.enqueue({ turns: [{ text: 'Built.' }] });

    const gated = await h.drive(task.id);

    expect(gated.baseRef).toBe(h.repo.originGit('rev-parse', 'main'));
    expect(await h.app.worktreeChanges(task.id)).toEqual({ committed: [], uncommitted: [] });

    h.commitInWorktree(task, { files: { 'done.txt': 'one\n' }, message: 'work' });

    expect((await h.app.worktreeChanges(task.id))?.committed).toEqual([
      { path: 'done.txt', insertions: 1, deletions: 0 },
    ]);
  });

  it('reads undefined once the worktree is cleaned', async () => {
    const h = harness();
    const task = h.newTask();
    h.app.clean(task.id, { force: true });

    expect(await h.app.worktreeChanges(task.id)).toBeUndefined();
  });
});

describe('FactoryApp.changeSet', () => {
  it('lists the changed files of the worktree, then of the kept branch once the worktree is cleaned', async () => {
    const h = harness();
    const task = h.newTask();
    h.commitInWorktree(task, { files: { 'done.txt': 'one\ntwo\n' }, message: 'work' });
    fs.writeFileSync(path.join(h.worktreePath(task), 'wip.txt'), 'wip\n');

    const before = await h.app.changeSet(task.id);
    h.app.clean(task.id, { force: true });
    const after = await h.app.changeSet(task.id);

    expect(before.source.kind).toBe('worktree');

    expect(before.files.map(({ path: name, commit }) => `${name} ${commit}`)).toEqual([
      'done.txt committed',
      'wip.txt uncommitted',
    ]);

    expect(after.source).toEqual({ kind: 'branch', branch: task.branch });
    expect(after.files.map(({ path: name, commit }) => `${name} ${commit}`)).toEqual(['done.txt committed']);
  });

  it('lists only the files of the task after the branch moved past origin/main', async () => {
    const h = harness();
    h.repo.addBareOrigin();
    h.repo.git('fetch', '-q', 'origin');
    const task = h.newTask();
    h.repo.advanceOriginMain({ files: { 'other.txt': 'other task\n' }, message: 'other task' });
    h.runner.enqueue({ turns: [{ text: 'Built.' }] });

    const gated = await h.drive(task.id);

    expect(gated.baseRef).not.toBe(h.repo.git('rev-parse', 'origin/main'));
    expect((await h.app.changeSet(task.id)).files).toEqual([]);

    h.commitInWorktree(task, { files: { 'done.txt': 'one\n' }, message: 'work' });

    expect((await h.app.changeSet(task.id)).files.map(file => file.path)).toEqual(['done.txt']);
  });

  it('compares an onboard task with the commit it was cut from', async () => {
    const h = harness();
    const task = h.newTask();
    h.repo.git('update-ref', 'refs/remotes/origin/main', 'main');
    setState(h, task.id, { kind: 'onboard' });

    expect((await h.app.changeSet(task.id)).source).toEqual({ kind: 'worktree', base: task.baseRef.slice(0, 8) });
  });

  it('rejects an unknown task', async () => {
    await expect(harness().app.changeSet('T-999')).rejects.toThrow(/No task T-999/);
  });
});

describe('FactoryApp changes of a stacked task', () => {
  async function changedPaths({ h, above }: StackedTasks): Promise<{ set: string[]; committed: string[] }> {
    const changes = await h.app.worktreeChanges(above.id);

    return {
      set: (await h.app.changeSet(above.id)).files.map(file => file.path),
      committed: changes?.committed.map(file => file.path) ?? [],
    };
  }

  const OWN_FILE_ONLY = { set: ['page.txt'], committed: ['page.txt'] };

  it("lists only the task's own file while the task below is open and after it merged", async () => {
    const stacked = await StackedTasks.create();
    await stacked.buildAbove();

    expect(await changedPaths(stacked)).toEqual(OWN_FILE_ONLY);

    stacked.squashMergeBelow();
    expect(await changedPaths(stacked)).toEqual(OWN_FILE_ONLY);

    await stacked.nextStage(stacked.above.id);
    expect(await changedPaths(stacked)).toEqual(OWN_FILE_ONLY);
  });

  it('names the branch below as the base until the stack has landed', async () => {
    const stacked = await StackedTasks.create();
    const { h, above, below } = stacked;
    await stacked.buildAbove();

    expect((await h.app.changeSet(above.id)).source).toEqual({ kind: 'worktree', base: `origin/${below.branch}` });

    h.repo.git('fetch', '-q', 'origin');
    stacked.squashMergeBelow();
    await stacked.nextStage(above.id);

    expect((await h.app.changeSet(above.id)).source).toEqual({ kind: 'worktree', base: 'origin/main' });
  });

  it('works without the local branch below', async () => {
    const stacked = await StackedTasks.create();
    await stacked.buildAbove();
    stacked.h.app.clean(stacked.below.id, { force: true });
    stacked.h.repo.git('branch', '-D', stacked.below.branch);

    expect(await changedPaths(stacked)).toEqual(OWN_FILE_ONLY);
  });
});

describe('FactoryApp.worktreeHead', () => {
  it('reads the HEAD commit, and undefined once the worktree is cleaned', () => {
    const h = harness();
    const task = h.newTask();

    expect(h.app.worktreeHead(task.id)).toBe(task.baseRef);
    h.app.clean(task.id, { force: true });
    expect(h.app.worktreeHead(task.id)).toBeUndefined();
  });
});

describe('FactoryApp.open', () => {
  it('tells the user to run fac init when .factory is missing', () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fac-bare-')));
    execFileSync('git', ['init', '-q'], { cwd: root });

    try {
      expect(() => FactoryApp.open(root, { cliArgv: ['fac'], environment: processEnvironment() })).toThrow(
        /run `fac init`/
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('opens from inside a task worktree at the main repo root', () => {
    const h = harness();
    const task = h.newTask();

    const app = FactoryApp.open(h.repo.paths.absolute(task.worktree), {
      cliArgv: ['fac'],
      environment: processEnvironment(),
    });

    expect(app.paths.repoRoot).toBe(h.repo.root);
  });
});

describe('FactoryApp gate questions', () => {
  function gateHarness(): DriverHarness {
    const created = GateFixture.harness();
    harnesses.push(created);

    return created;
  }

  it('returns the gate.json of the gate the task waits on', async () => {
    const h = gateHarness();
    const task = await GateFixture.awaitingTask(h, { 'gate.json': GateFixture.validGateFile() });

    expect(h.app.gateQuestions(task.id)).toEqual(GateFixture.validGate());
  });

  it('answer replies through the inbox like reply', async () => {
    const h = gateHarness();
    const task = await GateFixture.awaitingTask(h, { 'gate.json': GateFixture.validGateFile() });
    const before = h.store.readInbox(task.id, 0).nextCursor;

    h.app.answer(task.id, { answers: { store: 'Redis' } }, 'cli');

    expect(h.store.readInbox(task.id, before).events).toEqual([
      {
        type: 'reply',
        stage: 'synthesize',
        text: `Answers to the gate questions:\n- ${STORE_QUESTION} -> Redis (Recommended)`,
        at: anyString(),
        source: 'cli',
        answers: [{ id: 'store', question: STORE_QUESTION, choices: ['Redis (Recommended)'] }],
      },
    ]);

    expect(h.starter.started).toContain(task.id);
  });

  it('records the source of an answer', async () => {
    const h = gateHarness();
    const task = await GateFixture.awaitingTask(h, { 'gate.json': GateFixture.validGateFile() });
    const before = h.store.readInbox(task.id, 0).nextCursor;

    h.app.answer(task.id, { answers: { formats: ['CSV', 'JSON'] } }, 'tui');

    expect(h.store.readInbox(task.id, before).events).toEqual([
      expect.objectContaining({
        source: 'tui',
        answers: [{ id: 'formats', question: FORMATS_QUESTION, choices: ['CSV (Recommended)', 'JSON'] }],
      }),
    ]);
  });

  it('notes-only answer records a reply without answers', async () => {
    const h = gateHarness();
    const task = await GateFixture.awaitingTask(h, { 'gate.json': GateFixture.validGateFile() });
    const before = h.store.readInbox(task.id, 0).nextCursor;

    h.app.answer(task.id, { answers: {}, notes: 'Looks good.' }, 'skill');

    expect(h.store.readInbox(task.id, before).events).toEqual([
      { type: 'reply', stage: 'synthesize', text: 'Notes:\nLooks good.', at: anyString(), source: 'skill' },
    ]);
  });

  it('records the source of approvals and replies', async () => {
    const h = gateHarness();
    const replied = await GateFixture.awaitingTask(h, { 'gate.json': GateFixture.validGateFile() });
    const approved = await GateFixture.awaitingTask(h, { 'gate.json': GateFixture.validGateFile() });
    const before = h.store.readInbox(replied.id, 0).nextCursor;

    h.app.reply(replied.id, 'Use the cache.', 'skill');
    h.app.approve(approved.id, 'tui');

    expect(h.store.readInbox(replied.id, before).events).toEqual([
      { type: 'reply', stage: 'synthesize', text: 'Use the cache.', at: anyString(), source: 'skill' },
    ]);

    expect(h.store.readInbox(approved.id, before).events).toEqual([
      { type: 'approve', stage: 'synthesize', at: anyString(), source: 'tui' },
    ]);
  });

  it('logs the decisions of one task oldest first and of every task newest first', async () => {
    const h = gateHarness();
    const answered = await GateFixture.awaitingTask(h, { 'gate.json': GateFixture.validGateFile() });
    const approved = await GateFixture.awaitingTask(h, { 'gate.json': GateFixture.validGateFile() });

    h.app.answer(answered.id, { answers: { store: 'Redis' } }, 'tui');
    h.runner.enqueue(GateFixture.synthRun({ 'gate.json': GateFixture.validGateFile() }));
    await h.drive(answered.id);
    h.app.approve(answered.id, 'cli');
    h.app.approve(approved.id, 'skill');

    expect(h.app.decisionLog(answered.id)).toMatchObject([
      { taskId: answered.id, kind: 'answer', stage: 'synthesize', source: 'tui' },
      { taskId: answered.id, kind: 'approve', stage: 'synthesize', source: 'cli' },
    ]);

    expect(h.app.allDecisions()).toHaveLength(3);
    expect(h.app.allDecisions()).toEqual(newestFirst([h.app.decisionLog(answered.id), h.app.decisionLog(approved.id)]));
    expect(() => h.app.decisionLog('T-999')).toThrow(new FactoryError('No task T-999'));
  });

  it('refuses to answer a task that is not at a gate', () => {
    const h = gateHarness();
    const task = h.newTask();

    expect(() => {
      h.app.answer(task.id, { answers: { store: 'Redis' } }, 'cli');
    }).toThrow(`Cannot answer ${task.id}: it is ready (allowed when awaiting_gate).`);
  });

  it('points at the persona markdown when gate.json is not usable', async () => {
    const h = gateHarness();
    const task = await GateFixture.awaitingTask(h, {});

    expect(() => h.app.gateQuestions(task.id)).toThrow(
      new FactoryError(
        `${task.id} has no structured questions for "synthesize": gate.json is missing. Read questions.md in ` +
          `.factory/tasks/${task.id}/, then run \`fac approve ${task.id}\` or \`fac reply ${task.id} "<answer>"\`.`
      )
    );
  });

  it("names the stage's markdown files when the stage has none", async () => {
    const h = DriverHarness.create({
      workflow: { stages: [{ name: 'check', description: 'Check', run: 'true', gate: 'human' }] },
      personas: [],
    });

    harnesses.push(h);
    const task = h.newTask();
    await h.drive(task.id);

    expect(() => h.app.gateQuestions(task.id)).toThrow(`Read the stage's markdown files in .factory/tasks/${task.id}/`);
  });
});

describe('FactoryApp.recordArtifact', () => {
  const URL = 'https://claude.ai/artifact/x';

  function gateHarness(): DriverHarness {
    const created = GateFixture.harness();
    harnesses.push(created);

    return created;
  }

  function boardsGateFile(): string {
    return JSON.stringify({ ...GateFixture.validGate(), artifact: { boards: ['overview'] } });
  }

  it('marks the current gate published and returns its stage when gate.json lists boards', async () => {
    const h = gateHarness();
    const task = await GateFixture.awaitingTask(h, { 'gate.json': boardsGateFile() });
    expect(h.app.getTask(task.id).boardsUnpublished).toBe(true);

    const stage = h.app.recordArtifact(task.id, URL);

    expect(stage).toBe('synthesize');
    expect(h.app.gateQuestions(task.id).artifact).toEqual({ boards: ['overview'], published: URL });
    expect(h.app.getTask(task.id)).toMatchObject({ artifactUrl: URL, boardsUnpublished: false });
  });

  it('leaves gate.json alone and returns undefined when the gate has no artifact', async () => {
    const h = gateHarness();
    const task = await GateFixture.awaitingTask(h, { 'gate.json': GateFixture.validGateFile() });

    expect(h.app.recordArtifact(task.id, URL)).toBeUndefined();

    expect(h.store.readTaskFile(task.id, 'gate.json')).toBe(GateFixture.validGateFile());
    expect(h.app.getTask(task.id).artifactUrl).toBe(URL);
  });

  it('keeps the link after gate.json is removed', async () => {
    const h = gateHarness();
    const task = await GateFixture.awaitingTask(h, { 'gate.json': boardsGateFile() });
    h.app.recordArtifact(task.id, URL);

    h.store.removeTaskFile(task.id, 'gate.json');

    expect(h.app.getTask(task.id)).toMatchObject({ artifactUrl: URL, boardsUnpublished: false });
  });

  it('refuses an unknown task and a non-https URL', () => {
    const h = gateHarness();
    const task = h.newTask();

    expect(() => h.app.recordArtifact('T-999', URL)).toThrow('No task T-999');
    expect(() => h.app.recordArtifact(task.id, 'ftp://x')).toThrow(FactoryError);
  });

  it('has no link and no unpublished boards for a new task', () => {
    const h = gateHarness();
    const task = h.newTask();

    expect(h.app.getTask(task.id)).toMatchObject({ artifactUrl: undefined, boardsUnpublished: false });
  });
});
