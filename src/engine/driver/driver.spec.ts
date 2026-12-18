import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import type { RunRecord } from '../../tasks/task-state.js';
import type { DriverLock } from '../../tasks/task-store.js';
import type { PersonaInput, WorkflowInput } from '../../testing/temp-repo.js';

import { GhPullRequestService } from '../../github/gh-pull-request-service.js';
import { AcquireHookStore } from '../../testing/acquire-hook-store.js';
import { BriefFixture } from '../../testing/brief-fixture.js';
import { DriverHarness, type DriverHarnessInput } from '../../testing/driver-harness.js';
import { GateFixture } from '../../testing/gate-fixture.js';
import { GhStub } from '../../testing/gh-stub.js';
import { ReleaseHookStore } from '../../testing/release-hook-store.js';

const PERSONAS: PersonaInput[] = [
  { name: 'planner', description: 'Plans', writes: ['plan.md'], prompt: 'You plan.' },
  { name: 'synthesizer', description: 'Synthesizes', prompt: 'You synthesize.' },
  { name: 'builder', description: 'Builds', prompt: 'You build.' },
  { name: 'reviewer', description: 'Reviews', writes: ['review.md'], verdict: true, prompt: 'You review.' },
  { name: 'critic', description: 'Critiques', captureTo: 'critique.md', prompt: 'You critique.' },
];

const harnesses: DriverHarness[] = [];

function wallMsFromTimestamps(run: RunRecord | undefined): number {
  return Date.parse(run?.endedAt ?? '') - Date.parse(run?.startedAt ?? '');
}

function harness(workflow: WorkflowInput, extra: Partial<DriverHarnessInput> = {}): DriverHarness {
  const created = DriverHarness.create({ workflow, personas: PERSONAS, ...extra });
  harnesses.push(created);

  return created;
}

afterEach(async () => {
  await Promise.all(harnesses.splice(0).map(created => created.dispose()));
});

const planStage = (gate: 'auto' | 'human' = 'auto') => ({
  name: 'plan',
  description: 'Plan',
  persona: 'planner',
  gate,
});

const buildStage = { name: 'build', description: 'Build', persona: 'builder' };
const planRun = { turns: [{ text: 'Planned.', files: { 'plan.md': '# Plan' } }] };
const buildRun = { turns: [{ text: 'Built.' }] };

describe('TaskDriver gates', () => {
  it('stops at a human gate and advances after approve', async () => {
    const h = harness({ stages: [planStage('human'), buildStage] });
    const task = h.newTask();
    h.runner.enqueue(planRun, buildRun);

    const gated = await h.drive(task.id);
    expect(gated).toMatchObject({ stage: 'plan', status: 'awaiting_gate' });

    h.app.approve(task.id, 'cli');
    expect(h.starter.started).toEqual([task.id]);
    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(done.runs.map(run => run.stage)).toEqual(['plan', 'build']);
  });

  it('skips an if-needed gate when the persona says NEEDS_HUMAN: NO', async () => {
    const h = harness({
      stages: [{ name: 'synth', description: 'Synth', persona: 'synthesizer', gate: 'if-needed' }, buildStage],
    });

    const task = h.newTask();
    h.runner.enqueue({ turns: [{ text: 'No questions.\nNEEDS_HUMAN: NO' }] }, buildRun);

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');

    expect(done.runs.map(run => [run.stage, run.needsHuman])).toEqual([
      ['synth', false],
      ['build', undefined],
    ]);
  });

  it('waits at an if-needed gate when the persona gives no signal', async () => {
    const h = harness({
      stages: [{ name: 'synth', description: 'Synth', persona: 'synthesizer', gate: 'if-needed' }, buildStage],
    });

    const task = h.newTask();
    h.runner.enqueue({ turns: [{ text: 'Some questions.' }] });

    expect(await h.drive(task.id)).toMatchObject({ stage: 'synth', status: 'awaiting_gate' });
  });
});

describe('TaskDriver stage gate notes', () => {
  const stubs: GhStub[] = [];

  afterEach(() => {
    stubs.splice(0).forEach(stub => {
      stub.remove();
    });
  });

  function noteHarness(gateNote: string): { h: DriverHarness; gh: GhStub } {
    const gh = GhStub.create({ prNumber: 7 });
    stubs.push(gh);

    const h = harness(
      { stages: [{ name: 'ship', description: 'Ship', run: 'true', gate: 'human', gateNote }, buildStage] },
      { pullRequests: deps => new GhPullRequestService({ ...deps, env: { PATH: gh.path() } }) }
    );

    return { h, gh };
  }

  it('waits with the declared gate note', async () => {
    const { h, gh } = noteHarness('Approving ships ${FAC_TASK_ID} to ${FAC_BASE_BRANCH}.');
    const task = h.newTask();

    const gated = await h.drive(task.id);

    expect(gated).toMatchObject({ status: 'awaiting_gate', note: `Approving ships ${task.id} to main.` });
    expect(gh.calls()).toEqual([]);
  });

  it('renders the PR number from gh', async () => {
    const { h, gh } = noteHarness('PR #${FAC_PR_NUMBER}');
    const task = h.newTask();

    const gated = await h.drive(task.id);

    expect(gated.note).toBe('PR #7');
    expect(gh.calls()).toEqual([`pr view ${task.branch} --json number,state --jq "\\(.number) \\(.state)"`]);
  });
});

describe('TaskDriver failures', () => {
  it('blocks when a captureTo persona returns no text', async () => {
    const h = harness({ stages: [{ name: 'critique', description: 'Critique', persona: 'critic' }, buildStage] });
    const task = h.newTask();
    h.runner.enqueue({ turns: [{ text: '  ' }] });

    const blocked = await h.drive(task.id);

    expect(blocked).toMatchObject({ stage: 'critique', status: 'blocked' });
    expect(blocked.note).toMatch(/critic returned no text for critique\.md/);
    expect(h.taskFile(task.id, 'critique.md')).toBeUndefined();
  });

  it('loops a failing review back to build and blocks after maxLoops', async () => {
    const h = harness({
      stages: [
        buildStage,
        { name: 'review', description: 'Review', persona: 'reviewer', onFail: 'build', maxLoops: 2 },
      ],
    });

    const task = h.newTask();

    const failingReview = (n: number) => ({
      turns: [{ text: 'Found bugs.\nVERDICT: FAIL', files: { 'review.md': `finding ${n}: off by one` } }],
    });

    h.runner.enqueue(buildRun, failingReview(1), buildRun, failingReview(2), buildRun, failingReview(3));

    const blocked = await h.drive(task.id);

    expect(blocked).toMatchObject({ status: 'blocked', stage: 'review', loops: { review: 3 } });
    expect(blocked.note).toContain('reviewer verdict FAIL');
    expect(h.runner.runs[2]?.request.firstMessage).toContain('finding 1: off by one');
    expect(h.runner.remaining).toBe(0);
  });

  it('fails a persona stage that did not write its file', async () => {
    const h = harness({ stages: [planStage(), buildStage] });
    const task = h.newTask();
    h.runner.enqueue({ turns: [{ text: 'I forgot to write the plan.' }] });

    const blocked = await h.drive(task.id);

    expect(blocked).toMatchObject({ status: 'blocked', stage: 'plan', note: 'planner did not write plan.md' });
  });

  it('fails the task when the agent exits non-zero', async () => {
    const h = harness({ stages: [buildStage] });
    const task = h.newTask();
    h.runner.enqueue({ turns: [{ text: 'crash' }], exitCode: 2 });

    expect(await h.drive(task.id)).toMatchObject({ status: 'failed', note: 'builder exited with code 2' });
  });
});

describe('TaskDriver persona run requests', () => {
  it('passes vars.check to persona runs, and undefined when it is blank', async () => {
    const checked = harness({ vars: { check: 'pnpm check' }, stages: [buildStage] });
    checked.runner.enqueue(buildRun);
    await checked.drive(checked.newTask().id);

    const blank = harness({ vars: { check: '  ' }, stages: [buildStage] });
    blank.runner.enqueue(buildRun);
    await blank.drive(blank.newTask().id);

    expect(checked.runner.runs[0]?.request.checkCommand).toBe('pnpm check');
    expect(blank.runner.runs[0]?.request.checkCommand).toBeUndefined();
  });

  it('passes no check command to a persona with runsCheck: false', async () => {
    const h = harness(
      { vars: { check: 'pnpm check' }, stages: [buildStage] },
      { personas: [{ name: 'builder', description: 'Builds', prompt: 'You build.', runsCheck: false }] }
    );

    h.runner.enqueue(buildRun);

    await h.drive(h.newTask().id);

    expect(h.runner.runs[0]?.request.checkCommand).toBeUndefined();
  });
});

describe('TaskDriver inbox during a run', () => {
  it('delivers a message that arrives mid-run through the channel', async () => {
    const h = harness({ stages: [buildStage] });
    const task = h.newTask();

    const during = () => {
      h.append(task.id, { type: 'message', text: 'also add a test', at: h.at() });
    };

    h.runner.enqueue({ turns: [{ text: 'Working.', during }, { text: 'Added the test.' }] });

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(h.runner.runs[0]?.messages).toEqual([['also add a test']]);
    expect(done.inboxCursor).toBe(1);
  });

  it('pauses after the run without advancing the stage, and re-runs it on resume', async () => {
    const h = harness({ stages: [planStage(), buildStage] });
    const task = h.newTask();

    const during = () => {
      h.append(task.id, { type: 'pause', at: h.at() });
    };

    h.runner.enqueue({ turns: [{ text: 'Planned.', files: { 'plan.md': '# Plan' }, during }] });

    const paused = await h.drive(task.id);
    expect(paused).toMatchObject({ status: 'paused', stage: 'plan', note: 'paused by user' });

    h.app.resume(task.id);
    h.runner.enqueue(planRun, buildRun);
    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(done.runs.map(run => run.stage)).toEqual(['plan', 'plan', 'build']);
  });

  it.each([
    { ending: 'the run passes', events: [], status: 'done' },
    { ending: 'a pause', events: ['pause'], status: 'paused' },
    { ending: 'a stop', events: ['stop'], status: 'paused' },
  ] as const)('keeps a dependency added during a run that ends with $ending', async ({ events, status }) => {
    const h = harness({ stages: [buildStage] });
    const dependency = h.newTask('Dependency').id;
    const task = h.newTask().id;
    let seenDuringRun: string[] = [];

    const during = () => {
      h.app.addDependency(task, dependency);
      seenDuringRun = h.app.getTask(task).task.dependsOn;

      expect(() => h.app.addDependency(dependency, task)).toThrow(
        `${dependency} -> ${task} -> ${dependency} would form a cycle.`
      );

      events.forEach(type => {
        h.append(task, { type, at: h.at() });
      });
    };

    h.runner.enqueue({ turns: [{ text: 'Working.', during }] });

    const rested = await h.drive(task);

    expect(seenDuringRun).toEqual([dependency]);
    expect(rested).toMatchObject({ status, dependsOn: [dependency] });
    expect(h.task(task)).toEqual(rested);
    expect(h.runner.runs.map(run => run.messages)).toEqual([[]]);
  });

  it('revises the stage in its last session when the user replies at the gate', async () => {
    const h = harness({ stages: [planStage('human'), buildStage] });
    const task = h.newTask();
    h.runner.enqueue(planRun);
    await h.drive(task.id);

    h.app.reply(task.id, 'split the plan into two phases', 'cli');
    h.runner.enqueue({ turns: [{ text: 'Revised.', files: { 'plan.md': '# Plan v2' } }] });
    const regated = await h.drive(task.id);

    expect(regated).toMatchObject({ stage: 'plan', status: 'awaiting_gate' });
    const revision = h.runner.runs[1]?.request;
    expect(revision?.resumeSessionId).toBe(h.runner.runs[0]?.sessionId);
    expect(revision?.firstMessage).toContain('split the plan into two phases');
  });

  it('gives the first run, a revision and a chat of one stage the same session name', async () => {
    const h = harness({ stages: [planStage('human'), buildStage] });
    const task = h.newTask();
    h.runner.enqueue(planRun);
    await h.drive(task.id);
    h.app.reply(task.id, 'split the plan into two phases', 'cli');
    h.runner.enqueue({ turns: [{ text: 'Revised.', files: { 'plan.md': '# Plan v2' } }] });
    await h.drive(task.id);

    h.app.say(task.id, 'why two phases?');
    h.runner.enqueue({ turns: [{ text: 'Smaller reviews.' }] });
    await h.drive(task.id);

    const requests = h.runner.runs.map(run => run.request);

    expect(requests.map(request => request.sessionName)).toEqual([
      'fac T-001 plan (planner)',
      'fac T-001 plan (planner)',
      'fac T-001 plan (planner)',
    ]);

    expect(requests.slice(1).map(request => request.resumeSessionId)).toEqual([
      h.runner.runs[0]?.sessionId,
      h.runner.runs[0]?.sessionId,
    ]);
  });

  it('chats with the last session without changing state when the task is resting', async () => {
    const h = harness({ stages: [buildStage] });
    const task = h.newTask();
    h.runner.enqueue({ turns: [{ text: 'crash' }], exitCode: 2 });
    await h.drive(task.id);

    h.app.say(task.id, 'why did you crash?');
    h.runner.enqueue({ turns: [{ text: 'Out of disk.' }] });
    const after = await h.drive(task.id);

    expect(after).toMatchObject({ status: 'failed', stage: 'build' });

    expect(h.runner.runs[1]?.request).toMatchObject({
      firstMessage: 'why did you crash?',
      resumeSessionId: 'fake-session-1',
    });

    expect(after.runs).toHaveLength(2);
  });
});

describe('TaskDriver run usage', () => {
  it("persists the runner's tokens and cost on the persona run", async () => {
    const h = harness({ stages: [buildStage] });
    const task = h.newTask();
    const tokens = { inputTokens: 100, outputTokens: 20, cacheReadTokens: 5, cacheCreationTokens: 7 };
    h.runner.enqueue({ ...buildRun, tokens, sessionCostUsd: 0.25 });

    await h.drive(task.id);

    const run = h.task(task.id).runs[0];
    expect(run).toMatchObject({ ...tokens, costUsd: 0.25 });
    expect(run?.durationMs).toBe(wallMsFromTimestamps(run));
  });

  it('records no usage fields when the runner reports none', async () => {
    const h = harness({ stages: [buildStage] });
    const task = h.newTask();
    h.runner.enqueue(buildRun);

    await h.drive(task.id);

    const run = h.task(task.id).runs[0];
    expect(run).not.toHaveProperty('inputTokens');
    expect(run).not.toHaveProperty('costUsd');
  });

  it("stores the runner's note on the persona run and passes the stage", async () => {
    const h = harness({ stages: [buildStage] });
    const task = h.newTask();
    const note = 'claude did not exit after its last result; fac ended it after 60s';
    h.runner.enqueue({ ...buildRun, note });

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(done.runs[0]).toMatchObject({ exitCode: 0, note });
  });
});

describe('TaskDriver command and cleanup stages', () => {
  it('runs a command stage in the worktree with the FAC_* environment', async () => {
    const h = harness({
      vars: { deployTarget: 'prod' },
      stages: [
        {
          name: 'ship',
          description: 'Ship',
          run: 'echo "$FAC_TASK_ID $FAC_BRANCH $FAC_VAR_DEPLOY_TARGET $(pwd)" > "$FAC_TASK_DIR/env.txt"',
        },
      ],
    });

    const task = h.newTask();

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    const worktree = h.repo.paths.absolute(task.worktree);
    expect(h.taskFile(task.id, 'env.txt')).toBe(`${task.id} ${task.branch} prod ${worktree}\n`);
    expect(done.runs[0]).toMatchObject({ kind: 'command', exitCode: 0 });
    expect(done.runs[0]?.durationMs).toBe(wallMsFromTimestamps(done.runs[0]));
  });

  it('sends a failing command back to its onFail stage with the output tail', async () => {
    const h = harness({
      stages: [
        buildStage,
        { name: 'ship', description: 'Ship', run: 'echo boom; exit 3', onFail: 'build', maxLoops: 1 },
      ],
    });

    const task = h.newTask();
    h.runner.enqueue(buildRun, buildRun);

    const blocked = await h.drive(task.id);

    expect(blocked).toMatchObject({ status: 'blocked', stage: 'ship' });
    expect(blocked.note).toContain('command exited with code 3');
    expect(h.runner.runs[1]?.request.firstMessage).toContain('boom');
  });

  it('runs the setup command once before the first stage', async () => {
    const h = harness({ setup: 'echo ready > setup.txt', stages: [buildStage] });
    const task = h.newTask();
    h.runner.enqueue(buildRun);

    const done = await h.drive(task.id);

    expect(done).toMatchObject({ status: 'done', setupDone: true });
    expect(done.runs.map(run => run.kind)).toEqual(['setup', 'persona']);

    for (const run of done.runs) {
      expect(run.durationMs, `${run.kind} run`).toBe(wallMsFromTimestamps(run));
    }
    expect(fs.existsSync(path.join(h.repo.paths.absolute(task.worktree), 'setup.txt'))).toBe(true);
  });

  it('removes the worktree and keeps the branch in a cleanup stage', async () => {
    const h = harness({ stages: [{ name: 'cleanup', description: 'Clean up', action: 'cleanup' }] });
    const task = h.newTask();

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(h.worktreeExists(task)).toBe(false);
    expect(h.repo.git('branch', '--list', task.branch)).toContain(task.branch);
  });

  it('blocks cleanup when the worktree has uncommitted changes', async () => {
    const h = harness({ stages: [{ name: 'cleanup', description: 'Clean up', action: 'cleanup' }] });
    const task = h.newTask();
    fs.writeFileSync(path.join(h.repo.paths.absolute(task.worktree), 'wip.txt'), 'wip');

    const blocked = await h.drive(task.id);

    expect(blocked).toMatchObject({ status: 'blocked', note: 'worktree has uncommitted changes' });
    expect(h.worktreeExists(task)).toBe(true);
  });
});

describe('TaskDriver wakeups', () => {
  it('processes an event appended right after the lock is released', async () => {
    let store: ReleaseHookStore | undefined;

    const h = harness(
      { stages: [planStage('human'), buildStage] },
      { store: (paths, env) => (store = new ReleaseHookStore(paths, env)) }
    );

    const task = h.newTask();
    h.runner.enqueue(planRun, buildRun);

    store?.onFirstRelease(taskId => {
      h.append(taskId, { type: 'approve', stage: 'plan', at: h.at() });
    });

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
  });

  it('returns the current state without running when another driver holds the lock', async () => {
    const h = harness({ stages: [buildStage] });
    const task = h.newTask();
    const lock = h.store.acquireLock(task.id);

    const state = await h.drive(task.id);
    lock?.release();

    expect(state.status).toBe('ready');
    expect(h.runner.runs).toHaveLength(0);
  });

  it('keeps a dependency added during a run that is interrupted', async () => {
    const h = harness({ stages: [buildStage] });
    const dependency = h.newTask('Dependency').id;
    const task = h.newTask().id;
    const driver = h.driver();
    let interrupted: Promise<void> | undefined;

    const during = () => {
      h.app.addDependency(task, dependency);
      interrupted = driver.interrupt();
    };

    h.runner.enqueue({ turns: [{ text: 'Working.', during }] });

    await driver.drive(task);
    await interrupted;

    expect(h.task(task)).toMatchObject({ status: 'paused', dependsOn: [dependency] });
  });

  it('marks the task paused when interrupted mid-run', async () => {
    const h = harness({ stages: [buildStage] });
    const task = h.newTask();
    const driver = h.driver();
    let interrupted: Promise<void> | undefined;
    h.runner.enqueue({ turns: [{ text: 'Working.', during: () => void (interrupted = driver.interrupt()) }] });

    await h.drive(task.id, driver);
    await interrupted;

    expect(h.task(task.id)).toMatchObject({ status: 'paused', note: 'driver interrupted', stage: 'build' });
    const lock = h.store.acquireLock(task.id);
    expect(lock).toBeDefined();
    lock?.release();
  });
});

describe('TaskDriver and a brief update', () => {
  it('waits for a brief update, then starts', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    const update = f.lockBrief(task.id);
    const read: (string | undefined)[] = [];
    f.h.runner.enqueue(BriefFixture.answer('Sketched.', { during: () => void read.push(f.brief(task.id)) }));

    const driving = f.h.drive(task.id);
    expect(f.h.store.isDriverAlive(task.id)).toBe(false);
    f.h.store.writeTaskFile(task.id, 'brief.md', '# Add login\n\nSupport SSO too.');
    expect(f.h.task(task.id)).toEqual(task);
    update.release();
    const done = await driving;

    expect(done.status).toBe('done');
    expect(read).toEqual(['# Add login\n\nSupport SSO too.']);
  });

  it('gives its lock back to an update that began while it took the lock', async () => {
    const f = new BriefFixture({ store: (paths, env) => new AcquireHookStore(paths, env) });
    const task = f.queued();
    const updates: DriverLock[] = [];
    AcquireHookStore.of(f.h.store).onFirstAcquire(() => updates.push(f.lockBrief(task.id)));
    f.h.runner.enqueue(BriefFixture.answer('Sketched.'));

    const driving = f.h.drive(task.id);
    expect(updates).toHaveLength(1);
    expect(f.h.store.isDriverAlive(task.id)).toBe(false);
    expect(f.h.runner.runs).toHaveLength(0);
    updates[0]?.release();

    expect((await driving).status).toBe('done');
  });

  it('starts when the process that held the brief lock is dead', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    const crashed = JSON.stringify({ pid: spawnSync('true').pid, startedAt: f.h.at() });
    fs.writeFileSync(f.h.repo.paths.briefLockFile(task.id), crashed);
    f.h.runner.enqueue(BriefFixture.answer('Sketched.'));

    expect((await f.h.drive(task.id)).status).toBe('done');
  });

  it('leaves the task queued when interrupted while it waits', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    const update = f.lockBrief(task.id);
    const driver = f.h.driver();

    const driving = driver.drive(task.id);
    await driver.interrupt();
    const rested = await driving;
    update.release();

    expect(rested).toEqual(task);
    expect(f.h.runner.runs).toHaveLength(0);
  });
});

describe('TaskDriver gate questions', () => {
  function gateHarness(): DriverHarness {
    const created = GateFixture.harness();
    harnesses.push(created);

    return created;
  }

  it('waits with the normal gate note when gate.json is valid', async () => {
    const h = gateHarness();

    const gated = await GateFixture.awaitingTask(h, { 'gate.json': GateFixture.validGateFile() });

    expect(gated).toMatchObject({ status: 'awaiting_gate', note: 'Approve or reply to continue past "synthesize"' });
  });

  it.each([
    ['missing', {}, 'gate.json is missing'],
    ['invalid JSON', { 'gate.json': '{' }, 'gate.json is invalid: invalid JSON'],
    ['for another stage', { 'gate.json': GateFixture.validGateFile('design') }, 'gate.json is for stage "design"'],
  ])('still waits and notes markdown-only when gate.json is %s', async (_name, files, problem) => {
    const h = gateHarness();

    const gated = await GateFixture.awaitingTask(h, files);

    expect(gated.status).toBe('awaiting_gate');

    expect(gated.note).toContain(
      'Approve or reply to continue past "synthesize". Gate questions are only in markdown ('
    );

    expect(gated.note).toContain(problem);
    expect(gated.note).toContain('read questions.md in the task folder.');
  });

  it('appends markdown-only to the declared gate note', async () => {
    const h = GateFixture.harness({ gateNote: 'Read it.' });
    harnesses.push(h);

    const gated = await GateFixture.awaitingTask(h, {});

    expect(gated.note).toMatch(/^Read it\.\. Gate questions are only in markdown \(/);
  });

  it("deletes the previous round's gate.json before a re-run", async () => {
    const h = gateHarness();
    const task = await GateFixture.awaitingTask(h, { 'gate.json': GateFixture.validGateFile() });
    h.app.reply(task.id, 'Use Redis.', 'cli');
    h.runner.enqueue(GateFixture.synthRun());

    const regated = await h.drive(task.id);

    expect(regated.status).toBe('awaiting_gate');
    expect(regated.note).toContain('gate.json is missing');
    expect(h.taskFile(task.id, 'gate.json')).toBeUndefined();
  });

  it('does not read gate.json when the if-needed persona says NO', async () => {
    const h = gateHarness();
    const task = h.newTask();
    h.runner.enqueue(GateFixture.synthRun({ 'gate.json': '{' }, 'NO'), buildRun);

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(done.note).toBeUndefined();
  });
});
