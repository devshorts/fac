import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';

import type { RuntimeEnv } from '../../env/runtime-env.js';
import type { FactoryPaths } from '../../paths/factory-paths.js';
import type { TaskState } from '../../tasks/task-state.js';
import type { TaskView } from '../tasks/view/task-view.js';

import { FileTaskStore } from '../../tasks/file-task-store.js';
import { DriverHarness } from '../../testing/driver-harness.js';
import { GateFixture } from '../../testing/gate-fixture.js';

const ARTIFACT_URL = 'https://claude.ai/artifact/x';

/** Records the id of every state.yaml it parses. */
class ParseRecordingStore extends FileTaskStore {
  private readonly parsed: string[] = [];

  override load(taskId: string): TaskState {
    this.parsed.push(taskId);

    return super.load(taskId);
  }

  takeParsed(): string[] {
    return this.parsed.splice(0);
  }
}

/** A harness with ready tasks, whose store reports what each listing parses. */
class ListingFixture {
  readonly h: DriverHarness;
  private readonly store: ParseRecordingStore;

  constructor(taskCount: number) {
    let store: ParseRecordingStore | undefined;

    this.h = DriverHarness.create({
      store: (paths: FactoryPaths, env: RuntimeEnv) => (store = new ParseRecordingStore(paths, env)),
      workflow: {
        stages: [{ name: 'synthesize', description: 'Synthesize', persona: 'synthesizer', gate: 'if-needed' }],
      },
      personas: [{ name: 'synthesizer', description: 'Synthesizes', prompt: 'You synthesize.' }],
    });

    if (store === undefined) {
      throw new Error('the harness built no store');
    }
    this.store = store;

    for (let n = 0; n < taskCount; n += 1) {
      this.h.newTask();
    }
  }

  /** Lists the tasks; parsed holds the ids whose state.yaml this listing read. */
  list(): { views: TaskView[]; ids: string[]; parsed: string[] } {
    this.store.takeParsed();
    const views = this.h.app.listTasks();

    return { views, ids: views.map(view => view.task.id), parsed: this.store.takeParsed() };
  }

  stateFile(taskId: string): string {
    return this.h.repo.paths.stateFile(taskId);
  }

  view(taskId: string): TaskView | undefined {
    return this.list().views.find(view => view.task.id === taskId);
  }
}

const fixtures: ListingFixture[] = [];
const children: ChildProcess[] = [];

function listing(taskCount = 2): ListingFixture {
  const fixture = new ListingFixture(taskCount);
  fixtures.push(fixture);

  return fixture;
}

function boardsGateFile(): string {
  return JSON.stringify({ ...GateFixture.validGate(), artifact: { boards: ['overview'] } });
}

function liveProcess(): ChildProcess & { pid: number } {
  const child = spawn('sleep', ['60'], { stdio: 'ignore' });
  children.push(child);
  if (child.pid === undefined) {
    throw new Error('sleep did not start');
  }

  return Object.assign(child, { pid: child.pid });
}

afterEach(async () => {
  children.splice(0).forEach(child => child.kill('SIGKILL'));

  await Promise.all(fixtures.splice(0).map(fixture => fixture.h.dispose()));
});

describe('FactoryApp.listTasks', () => {
  it('parses no state.yaml when no file changed since the previous listing', () => {
    const tasks = listing();
    const first = tasks.list();

    const second = tasks.list();

    expect(first.parsed).toEqual(['T-001', 'T-002']);
    expect(second.parsed).toEqual([]);
    expect(second.views).toEqual(first.views);
  });

  it('parses only the task that was saved', () => {
    const tasks = listing();
    tasks.list();

    tasks.h.store.save({ ...tasks.h.task('T-002'), status: 'paused' });
    const next = tasks.list();

    expect(next.parsed).toEqual(['T-002']);
    expect(next.views.map(view => view.task.status)).toEqual(['ready', 'paused']);
  });

  it('lists the new title after a rename', async () => {
    const tasks = listing();
    tasks.list();

    await tasks.h.app.rename('T-002', 'New title');

    expect(tasks.list().views.map(view => view.task.title)).toEqual(['Add login', 'New title']);
  });

  it('sees new content of the same length and modification time', () => {
    const tasks = listing();
    tasks.list();
    const file = tasks.stateFile('T-001');
    const before = fs.statSync(file);

    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('title: Add login', 'title: Add logup'));
    fs.utimesSync(file, before.atime, before.mtime);
    const next = tasks.list();

    expect(fs.statSync(file).size).toBe(before.size);
    expect(next.parsed).toEqual(['T-001']);
    expect(next.views[0]?.task.title).toBe('Add logup');
  });

  it('shows an added, changed and removed artifact.json', () => {
    const tasks = listing(1);
    tasks.list();

    tasks.h.app.recordArtifact('T-001', ARTIFACT_URL);
    expect(tasks.view('T-001')?.artifactUrl).toBe(ARTIFACT_URL);

    tasks.h.app.recordArtifact('T-001', `${ARTIFACT_URL}2`);
    expect(tasks.view('T-001')?.artifactUrl).toBe(`${ARTIFACT_URL}2`);

    tasks.h.store.removeTaskFile('T-001', 'artifact.json');
    expect(tasks.view('T-001')?.artifactUrl).toBeUndefined();
  });

  it('shows an added, changed and removed gate.json', () => {
    const tasks = listing(1);
    tasks.list();

    tasks.h.store.writeTaskFile('T-001', 'gate.json', boardsGateFile());
    expect(tasks.view('T-001')?.boardsUnpublished).toBe(true);

    tasks.h.store.writeTaskFile('T-001', 'gate.json', GateFixture.validGateFile());
    expect(tasks.view('T-001')?.boardsUnpublished).toBe(false);

    tasks.h.store.writeTaskFile('T-001', 'gate.json', boardsGateFile());
    expect(tasks.view('T-001')?.boardsUnpublished).toBe(true);

    tasks.h.store.removeTaskFile('T-001', 'gate.json');
    expect(tasks.view('T-001')?.boardsUnpublished).toBe(false);
  });

  it.each([
    { name: 'two questions', status: 'awaiting_gate', questions: 2, expected: 2 },
    { name: 'one question', status: 'awaiting_gate', questions: 1, expected: 1 },
    { name: 'no questions', status: 'awaiting_gate', questions: 0, expected: 0 },
    { name: 'a task that is not waiting', status: 'paused', questions: 2, expected: undefined },
  ] as const)('counts the questions of a waiting task: $name', ({ status, questions, expected }) => {
    const tasks = listing(1);
    const gate = GateFixture.validGate();
    tasks.h.store.save({ ...tasks.h.task('T-001'), status });

    tasks.h.store.writeTaskFile(
      'T-001',
      'gate.json',
      JSON.stringify({ ...gate, questions: gate.questions.slice(0, questions) })
    );

    expect(tasks.view('T-001')?.gateQuestionCount).toBe(expected);
  });

  it.each([
    { name: 'missing', file: undefined },
    { name: 'invalid', file: '{"stage": "synthesize"}' },
    { name: 'for another stage', file: GateFixture.validGateFile('build') },
  ])('counts no questions when gate.json is $name', ({ file }) => {
    const tasks = listing(1);
    tasks.h.store.save({ ...tasks.h.task('T-001'), status: 'awaiting_gate' });
    if (file !== undefined) {
      tasks.h.store.writeTaskFile('T-001', 'gate.json', file);
    }

    expect(tasks.view('T-001')?.gateQuestionCount).toBeUndefined();
  });

  it('shows a brief message and the update of its conversation', () => {
    const tasks = listing(1);
    expect(tasks.view('T-001')?.briefChat).toBeUndefined();

    tasks.h.append('T-001', { type: 'message', text: 'Support SSO too.', at: tasks.h.at() });
    expect(tasks.view('T-001')?.briefChat?.status).toBe('waiting');

    tasks.h.store.writeTaskFile('T-001', 'brief-chat.yaml', 'handledCursor: 1\nreadCursor: 1\n');
    expect(tasks.view('T-001')?.briefChat?.status).toBe('idle');
  });

  it('skips only the task whose brief-chat.yaml is unreadable', () => {
    const tasks = listing();

    tasks.h.store.writeTaskFile('T-001', 'brief-chat.yaml', 'readCursor: many\n');
    expect(tasks.list().ids).toEqual(['T-002']);

    tasks.h.store.removeTaskFile('T-001', 'brief-chat.yaml');
    expect(tasks.list().ids).toEqual(['T-001', 'T-002']);
  });

  it('adds a new task and drops a deleted one', () => {
    const tasks = listing();
    tasks.list();

    tasks.h.newTask();
    expect(tasks.list().ids).toEqual(['T-001', 'T-002', 'T-003']);

    fs.rmSync(tasks.h.repo.paths.taskDir('T-001'), { recursive: true });
    expect(tasks.list().ids).toEqual(['T-002', 'T-003']);
  });

  it('shows a new child without parsing the parent again', () => {
    const tasks = listing();
    expect(tasks.list().views.map(view => view.children)).toEqual([[], []]);

    tasks.h.newPart('T-001', 'Part');
    const next = tasks.list();

    expect(next.views.map(view => view.children)).toEqual([['T-003'], [], []]);
    expect(next.parsed).toEqual(['T-003']);
  });

  it('skips a task while its state.yaml is unreadable', () => {
    const tasks = listing();
    const valid = fs.readFileSync(tasks.stateFile('T-001'), 'utf8');
    tasks.list();

    fs.writeFileSync(tasks.stateFile('T-001'), 'not: [valid');
    expect(tasks.list().ids).toEqual(['T-002']);

    fs.writeFileSync(tasks.stateFile('T-001'), valid);
    expect(tasks.list().ids).toEqual(['T-001', 'T-002']);
  });

  it('shows a resumed task as waiting for a slot until its driver lives', () => {
    const tasks = listing();
    tasks.h.store.save({ ...tasks.h.task('T-001'), status: 'running' });
    tasks.h.store.appendInbox('T-001', { type: 'resume', at: tasks.h.at() });

    expect(tasks.view('T-001')).toMatchObject({ waitsForSlot: true, stale: false, needsYou: false });

    tasks.h.lock('T-001');

    expect(tasks.view('T-001')).toMatchObject({ waitsForSlot: false, stale: false, needsYou: false });
  });

  it('shows a running task as stale once its driver died without touching a file', async () => {
    const tasks = listing();
    const driver = liveProcess();
    tasks.h.store.save({ ...tasks.h.task('T-001'), status: 'running' });
    const startedAt = tasks.h.at();
    fs.writeFileSync(tasks.h.repo.paths.lockFile('T-001'), JSON.stringify({ pid: driver.pid, startedAt }));

    expect(tasks.view('T-001')).toMatchObject({
      driverAlive: true,
      driverStartedAt: startedAt,
      stale: false,
      needsYou: false,
    });

    const exited = once(driver, 'exit');
    driver.kill('SIGKILL');
    await exited;
    const next = tasks.list();

    expect(next.parsed).toEqual([]);
    expect(next.views[0]).toMatchObject({ driverAlive: false, stale: true, needsYou: true });
    expect(next.views[0]).not.toHaveProperty('driverStartedAt');
  });
});
