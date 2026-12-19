import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import type { TaskState } from '../../tasks/task-state.js';
import type { ScriptedRun } from '../../testing/fake-runner.js';
import type { TempRepo } from '../../testing/temp-repo.js';

import { loadFactoryConfig } from '../../config/loader.js';
import { CheckTrialsSchema } from '../../onboard/onboarding-files.js';
import { GateQuestionsSchema } from '../../tasks/gate-questions.js';
import { DriverHarness } from '../../testing/driver-harness.js';
import { DEFAULT_DRAFTS, FAILING_CHECK, OnboardingFixture, PASSING_CHECK } from '../../testing/onboarding-fixture.js';
import { FactoryError } from '../errors.js';

const harnesses: DriverHarness[] = [];

afterEach(async () => {
  await Promise.all(harnesses.splice(0).map(created => created.dispose()));
});

function harness(): DriverHarness {
  const created = OnboardingFixture.harness();
  harnesses.push(created);

  return created;
}

/** Starts onboarding and drives it through scan and trial-checks to the propose gate. */
async function atGate(h: DriverHarness, runs: ScriptedRun[] = OnboardingFixture.onboarderRuns()): Promise<TaskState> {
  const { task } = h.app.startOnboarding({ hold: { source: 'cli' } });
  h.runner.enqueue(...runs);

  return h.drive(task.id);
}

async function approveAndDrive(h: DriverHarness, taskId: string): Promise<TaskState> {
  h.app.approve(taskId, 'cli');

  return h.drive(taskId);
}

function factoryFile(h: DriverHarness, relative: string): string {
  return fs.readFileSync(path.join(h.repo.paths.factoryDir, relative), 'utf8');
}

function writeFactoryFile(h: DriverHarness, relative: string, content: string): void {
  fs.writeFileSync(path.join(h.repo.paths.factoryDir, relative), content);
}

function commentLines(text: string): string[] {
  return text
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.startsWith('#'));
}

describe('FactoryApp onboarding', () => {
  it('starts an onboard task from HEAD at the scan stage', () => {
    const h = harness();

    const { task } = h.app.startOnboarding({});

    expect(task).toMatchObject({ kind: 'onboard', title: 'Onboard fac to this repo', stage: 'scan', status: 'ready' });
    expect(task.baseRef).toBe(h.repo.git('rev-parse', 'HEAD'));
    expect(task.queueRank).toBeDefined();
    expect(task.dependsOn).toEqual([]);
    expect(h.worktreeExists(task)).toBe(true);
    expect(h.taskFile(task.id, 'brief.md')).toContain('# Onboard fac to this repo');
    expect(h.starter.started).toEqual([task.id]);
  });

  it('keeps an onboard task on the commit it was cut from', async () => {
    const h = harness();
    h.repo.addBareOrigin();
    const { task } = h.app.startOnboarding({ hold: { source: 'cli' } });
    h.repo.advanceOriginMain({ files: { 'other.txt': 'other task\n' }, message: 'other task' });
    h.runner.enqueue(...OnboardingFixture.onboarderRuns());

    const gated = await h.drive(task.id);

    const cutFrom = h.repo.git('rev-parse', 'HEAD');
    expect(gated).toMatchObject({ status: 'awaiting_gate', baseRef: cutFrom });
    expect(h.worktreeGit(task, 'rev-parse', 'HEAD')).toBe(cutFrom);
    expect(h.taskFile(task.id, 'driver.log')).toBeUndefined();
  });

  it('snapshots the live .factory, uncommitted edits included, into current/', () => {
    const h = harness();
    writeFactoryFile(h, 'context/extra.md', '- not committed yet\n');

    const { task } = h.app.startOnboarding({ hold: { source: 'cli' } });

    const current = OnboardingFixture.snapshotDir(path.join(h.repo.paths.taskDir(task.id), 'current'));
    expect(current).toEqual(OnboardingFixture.snapshot(h.repo.paths));
    expect(current.get('context/extra.md')?.toString()).toBe('- not committed yet\n');
    expect([...current.keys()].filter(key => key.startsWith('tasks/') || key.startsWith('worktrees/'))).toEqual([]);
  });

  it('ends at the propose gate with setup, check and deploy questions', async () => {
    const h = harness();

    const gated = await atGate(h);

    expect(gated).toMatchObject({ status: 'awaiting_gate', stage: 'propose' });
    const gate = GateQuestionsSchema.parse(JSON.parse(h.taskFile(gated.id, 'gate.json') ?? ''));
    expect(gate.questions.map(question => question.id)).toEqual(expect.arrayContaining(['setup', 'check', 'deploy']));
    expect(h.app.getTask(gated.id).gate).toBe('human');
    expect(h.app.gateQuestions(gated.id).stage).toBe('propose');
  });

  it('trials each candidate check in the worktree and records the result', async () => {
    const h = harness();

    const gated = await atGate(h);

    const trials = CheckTrialsSchema.parse(JSON.parse(h.taskFile(gated.id, 'check-trials.json') ?? ''));

    expect(trials.checks.map(trial => [trial.name, trial.passed])).toEqual([
      [PASSING_CHECK.name, true],
      [FAILING_CHECK.name, false],
    ]);

    expect(trials.checks[1]?.reason).toBe('exit code 3: lint failed');
    expect(gated.runs.find(run => run.kind === 'trial-checks')).toMatchObject({ stage: 'trial-checks', exitCode: 0 });
  });

  it('blocks at trial-checks when the scan wrote no candidates.json', async () => {
    const h = harness();
    const scan: ScriptedRun = { turns: [{ text: 'Scanned.', files: { 'scan.md': 'facts', 'candidates.json': '{' } }] };

    const blocked = await atGate(h, [scan]);

    expect(blocked).toMatchObject({ status: 'blocked', stage: 'trial-checks' });
    expect(blocked.note).toMatch(/^Cannot run check trials: candidates.json is invalid: invalid JSON: /);
  });

  it('reviews an onboard task and nothing for a change task', async () => {
    const h = harness();
    const gated = await atGate(h);
    const change = h.newTask();

    const review = h.app.onboardingReview(gated.id, { color: false });

    expect(review?.proposal).toMatchObject({ ok: true, value: { check: PASSING_CHECK.command } });
    expect(review?.drafts).toMatchObject({ ok: true, value: { total: Object.keys(DEFAULT_DRAFTS).length } });
    expect(h.app.onboardingReview(change.id, { color: false })).toBeUndefined();
  });

  it('changes nothing under .factory before approval', async () => {
    const h = harness();
    const before = OnboardingFixture.snapshot(h.repo.paths);

    await atGate(h);

    expect(OnboardingFixture.snapshot(h.repo.paths)).toEqual(before);
  });

  it('applies the proposal on approve and keeps every factory.yaml comment', async () => {
    const h = harness();
    const original = factoryFile(h, 'factory.yaml');
    const gated = await atGate(h);

    const done = await approveAndDrive(h, gated.id);

    expect(done.status).toBe('done');
    const edited = factoryFile(h, 'factory.yaml');

    for (const line of commentLines(original)) {
      expect(edited).toContain(line);
    }
    const { workflow } = loadFactoryConfig(h.repo.paths);

    expect(workflow).toMatchObject({
      setup: 'pnpm install --frozen-lockfile',
      vars: { check: PASSING_CHECK.command, deploy: './scripts/deploy.sh' },
    });

    expect(workflow.stages.map(stage => stage.name)).not.toContain('design');
    expect(h.worktreeExists(done)).toBe(false);
  });

  it('leaves a failed check out of vars.check and names it with its reason in onboarding.md', async () => {
    const h = harness();
    const gated = await atGate(h);

    await approveAndDrive(h, gated.id);

    expect(loadFactoryConfig(h.repo.paths).workflow.vars.check).toBe(PASSING_CHECK.command);

    expect(h.taskFile(gated.id, 'onboarding.md')).toContain(
      `${FAILING_CHECK.name} (\`${FAILING_CHECK.command}\`): exit code 3`
    );
  });

  it('blocks a proposal whose check includes a failed trial and writes nothing', async () => {
    const h = harness();
    const check = `${PASSING_CHECK.command} && ${FAILING_CHECK.command}`;
    const gated = await atGate(h, [OnboardingFixture.scanRun(), OnboardingFixture.proposeRun({ proposal: { check } })]);
    const before = OnboardingFixture.snapshot(h.repo.paths);

    const blocked = await approveAndDrive(h, gated.id);

    expect(blocked).toMatchObject({ status: 'blocked', stage: 'apply' });

    expect(blocked.note).toContain(
      `failed trial "${FAILING_CHECK.name}" (${FAILING_CHECK.command}): exit code 3: lint failed`
    );

    expect(OnboardingFixture.snapshot(h.repo.paths)).toEqual(before);
  });

  it('writes the drafts and leaves every persona yaml alone', async () => {
    const h = harness();
    const before = OnboardingFixture.snapshot(h.repo.paths);
    const gated = await atGate(h);

    await approveAndDrive(h, gated.id);

    for (const [relative, content] of Object.entries(DEFAULT_DRAFTS)) {
      expect(factoryFile(h, relative)).toBe(content);
    }
    const after = OnboardingFixture.snapshot(h.repo.paths);

    const personaYamls = [...before].filter(
      ([relative]) => relative.startsWith('personas/') && relative.endsWith('.yaml')
    );

    for (const [relative, bytes] of personaYamls) {
      expect(after.get(relative)).toEqual(bytes);
    }
  });

  it('keeps hand edits on a second onboarding whose drafts leave those files alone', async () => {
    const h = harness();
    const first = await atGate(h);
    await approveAndDrive(h, first.id);
    writeFactoryFile(h, 'context/repo.md', '- edited by hand\n');
    writeFactoryFile(h, 'personas/reviewer.local.md', '- reviewer note by hand\n');
    const drafts = { 'personas/ci-shepherd.local.md': '- CI is GitHub Actions (.github/workflows/ci.yml)\n' };

    const second = await atGate(h, [OnboardingFixture.scanRun(), OnboardingFixture.proposeRun({ drafts })]);
    const done = await approveAndDrive(h, second.id);

    expect(done.status).toBe('done');
    expect(factoryFile(h, 'context/repo.md')).toBe('- edited by hand\n');
    expect(factoryFile(h, 'personas/reviewer.local.md')).toBe('- reviewer note by hand\n');
    const current = OnboardingFixture.snapshotDir(path.join(h.repo.paths.taskDir(second.id), 'current'));
    expect(current.get('context/repo.md')?.toString()).toBe('- edited by hand\n');
    expect(current.get('personas/reviewer.local.md')?.toString()).toBe('- reviewer note by hand\n');
  });

  it('revises on a reply: resumes the propose session with the reply and returns to the gate', async () => {
    const h = harness();
    const gated = await atGate(h);
    h.runner.enqueue(OnboardingFixture.proposeRun({ proposal: { setup: 'npm ci' } }));

    h.app.reply(gated.id, 'This repo uses npm, not pnpm.', 'cli');
    const revised = await h.drive(gated.id);

    const [, first, second] = h.runner.runs;
    expect(second?.request.resumeSessionId).toBe(first?.sessionId);
    expect(second?.request.firstMessage).toContain('This repo uses npm, not pnpm.');
    expect(revised).toMatchObject({ status: 'awaiting_gate', stage: 'propose' });
  });

  it('applies the revised proposal after an answer without stopping at the gate again', async () => {
    const h = harness();
    const gated = await atGate(h);
    h.runner.enqueue(OnboardingFixture.proposeRun({ proposal: { setup: 'npm ci', check: 'npm test' } }));

    h.app.answer(gated.id, { answers: { setup: 'npm ci', check: 'npm test' } }, 'cli');
    const done = await h.drive(gated.id);

    expect(done.status).toBe('done');
    expect(loadFactoryConfig(h.repo.paths).workflow).toMatchObject({ setup: 'npm ci', vars: { check: 'npm test' } });
  });

  it('records the apply run', async () => {
    const h = harness();
    const gated = await atGate(h);

    const done = await approveAndDrive(h, gated.id);

    expect(done.runs.find(run => run.kind === 'apply-onboarding')).toMatchObject({ stage: 'apply', exitCode: 0 });
  });

  it('blocks on a bad draft, records exit code 1 and writes nothing', async () => {
    const h = harness();
    const drafts = { ...DEFAULT_DRAFTS, 'personas/nobody.local.md': 'x' };
    const gated = await atGate(h, [OnboardingFixture.scanRun(), OnboardingFixture.proposeRun({ drafts })]);
    const before = OnboardingFixture.snapshot(h.repo.paths);

    const blocked = await approveAndDrive(h, gated.id);

    expect(blocked).toMatchObject({ status: 'blocked', stage: 'apply' });
    expect(blocked.note).toContain('personas/nobody.local.md');
    expect(blocked.runs.find(run => run.kind === 'apply-onboarding')?.exitCode).toBe(1);
    expect(OnboardingFixture.snapshot(h.repo.paths)).toEqual(before);
  });

  it('stamps the rejected apply reason in its run log with the clock', async () => {
    const h = harness();
    const drafts = { ...DEFAULT_DRAFTS, 'personas/nobody.local.md': 'x' };
    const gated = await atGate(h, [OnboardingFixture.scanRun(), OnboardingFixture.proposeRun({ drafts })]);

    const blocked = await approveAndDrive(h, gated.id);

    const apply = blocked.runs.find(run => run.kind === 'apply-onboarding');
    const [line] = (h.taskFile(blocked.id, apply?.logPath ?? '') ?? '').trim().split('\n');
    const record = JSON.parse(line ?? '{}') as { stream?: string; at?: string };
    expect(record.stream).toBe('stderr');
    expect(Date.parse(record.at ?? '')).toBeGreaterThanOrEqual(Date.parse(apply?.startedAt ?? ''));
    expect(Date.parse(record.at ?? '')).toBeLessThanOrEqual(Date.parse(apply?.endedAt ?? ''));
  });
});

describe('FactoryApp.startOnboarding errors', () => {
  it('needs the onboarder persona', () => {
    const repo = OnboardingFixture.repo();
    fs.rmSync(path.join(repo.paths.personasDir, 'onboarder.yaml'));
    const h = harnessFrom(repo);

    expect(() => h.app.startOnboarding({ hold: { source: 'cli' } })).toThrow(
      new FactoryError('No onboarder persona in .factory/personas/. Run `fac init` to add the shipped personas.')
    );
  });

  it('needs a commit', () => {
    const h = harness();
    h.repo.git('update-ref', '-d', 'refs/heads/main');

    expect(() => h.app.startOnboarding({ hold: { source: 'cli' } })).toThrow(
      new FactoryError('This repo has no commits. Commit once, then start onboarding.')
    );

    expect(h.store.list()).toEqual([]);
  });

  it('refuses a second onboarding while one is active and names it', () => {
    const h = harness();
    const { task: first } = h.app.startOnboarding({ hold: { source: 'cli' } });

    expect(() => h.app.startOnboarding({ hold: { source: 'cli' } })).toThrow(
      new FactoryError(`${first.id} is already onboarding this repo (ready). Continue that task instead.`)
    );
  });
});

function harnessFrom(repo: TempRepo): DriverHarness {
  const created = DriverHarness.fromRepo(repo);
  harnesses.push(created);

  return created;
}
