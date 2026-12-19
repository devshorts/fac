import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { personaEntries } from '../config/schema.js';
import { FactoryPaths } from '../paths/factory-paths.js';
import { agentRun, FakeFactoryApp, taskView, tuiTestConfig } from '../testing/fake-factory-app.js';
import { GateFixture, STORE_QUESTION } from '../testing/gate-fixture.js';
import { ShippedConfig } from '../testing/shipped-config.js';
import { TastingWorkflow } from '../testing/tasting-workflow.js';
import { BLOCKED_NOTE, WebFixture } from '../testing/web-fixture.js';
import { RunLogCaches } from './run-log-caches.js';
import { buildDashboardResponse, buildTaskRow, readTaskRowSource } from './task-row.js';

describe('buildTaskRow', () => {
  let fixture: WebFixture;

  beforeAll(async () => {
    fixture = await WebFixture.create();
  });

  afterAll(async () => {
    await fixture.dispose();
  });

  function row(taskId: string) {
    return buildTaskRow(
      fixture.app,
      new RunLogCaches(fixture.app),
      readTaskRowSource(fixture.app, fixture.app.getTask(taskId))
    );
  }

  it('gives a task at a gate its questions, answer commands and fac approve', () => {
    const gated = row('T-001');

    expect(gated.waiting).toBe('answer questions');
    expect(gated.keyFile).toBe('questions.md');
    expect(gated.stages).toEqual(['synthesize', 'build']);
    expect(gated.persona).toEqual({ persona: 'synthesizer', runner: 'claude' });
    expect(gated.gate?.kind).toBe('questions');
    if (gated.gate?.kind !== 'questions') {
      throw new Error('expected questions');
    }
    expect(gated.gate.questions.questions[0]?.question).toBe(STORE_QUESTION);
    expect(gated.gate.answerCommands.store).toBe('fac answer T-001 --json \'{"answers":{"store":"Redis"}}\'');
    expect(gated.next).toEqual({ kind: 'approve', command: 'fac approve T-001' });
    expect(gated.openCommand).toBe('fac open T-001');
  });

  it('gives a blocked task fac resume and no gate', () => {
    const blocked = row('T-004');

    expect(blocked.next).toEqual({ kind: 'resume', command: 'fac resume T-004' });
    expect(blocked.gate).toBeUndefined();
    expect(blocked.view.task.note).toBe(BLOCKED_NOTE);
  });

  it('gives a task that does not need you no next command', () => {
    const idle = row('T-002');

    expect(idle.next).toBeUndefined();
    expect(idle.waiting).toBeUndefined();
    expect(idle.gate).toBeUndefined();
  });

  it('reports a missing gate.json as a gate problem', () => {
    const gateFile = path.join(fixture.app.paths.taskDir('T-001'), 'gate.json');
    fs.rmSync(gateFile);

    try {
      const gated = row('T-001');

      expect(gated.gate?.kind).toBe('problem');
      expect(gated.next).toEqual({ kind: 'approve', command: 'fac approve T-001' });
    } finally {
      fs.writeFileSync(gateFile, GateFixture.validGateFile());
    }
  });

  it('orders the dashboard like the TUI and lists the workflow stages', () => {
    const dashboard = buildDashboardResponse(fixture.app, new RunLogCaches(fixture.app));

    expect(dashboard.stages).toEqual(['synthesize', 'build']);
    expect(dashboard.tasks.map(task => task.view.task.id)).toEqual(['T-001', 'T-004', 'T-002', 'T-003']);
  });
});

describe('buildTaskRow over a fake app', () => {
  it('names a stale driver with the task note and no command', () => {
    const app = new FakeFactoryApp(new FactoryPaths('/nowhere'), [
      taskView('T-001', { status: 'running', stale: true }),
      taskView('T-002', { status: 'running', stale: true, note: 'killed' }),
    ]);

    const logs = new RunLogCaches(app);

    expect(buildTaskRow(app, logs, readTaskRowSource(app, app.getTask('T-001'))).next).toEqual({
      kind: 'none',
      note: 'driver stopped',
    });

    expect(buildTaskRow(app, logs, readTaskRowSource(app, app.getTask('T-002'))).next).toEqual({
      kind: 'none',
      note: 'killed',
    });
  });

  it('offers no gate to a task whose gate was answered', () => {
    const app = new FakeFactoryApp(new FactoryPaths('/nowhere'), [
      taskView('T-001', { status: 'awaiting_gate', waitsForSlot: true }),
    ]);

    const built = buildTaskRow(app, new RunLogCaches(app), readTaskRowSource(app, app.getTask('T-001')));

    expect(built.gate).toBeUndefined();
  });

  it('tells how to go on from a brainstorm and offers no gate command', () => {
    const view = taskView('T-001', { status: 'brainstorming', brainstorm: { held: { next: 'gate', talked: false } } });
    const app = new FakeFactoryApp(new FactoryPaths('/repo'), [view]);

    const row = buildTaskRow(app, new RunLogCaches(app), readTaskRowSource(app, view));

    expect(row).toMatchObject({ waiting: 'end brainstorm', next: { kind: 'none' } });
    expect(row.next).toHaveProperty('note', expect.stringContaining('fac brainstorm T-001 --off'));
    expect(row.gate).toBeUndefined();
  });

  it('tells a held task with a session how to talk with its agent', () => {
    const run = agentRun('r1', { stage: 'plan', persona: 'planner', startedAt: '2026-01-01T10:00:00.000Z' });

    const view = taskView('T-001', {
      status: 'brainstorming',
      runs: [{ ...run, sessionId: 'sess-1' }],
      brainstorm: { held: { next: 'gate', talked: false } },
    });

    const app = new FakeFactoryApp(new FactoryPaths('/repo'), [view]);

    const row = buildTaskRow(app, new RunLogCaches(app), readTaskRowSource(app, view));

    expect(row.next).toMatchObject({ kind: 'none' });
    expect(row.next).toHaveProperty('note', expect.stringContaining('fac say T-001'));
    expect(row.next).toHaveProperty('note', expect.stringContaining('fac brainstorm T-001 --off'));
  });

  it('gives a running task with brainstorm mode on no note', () => {
    const view = taskView('T-001', { status: 'running', brainstorm: {} });
    const app = new FakeFactoryApp(new FactoryPaths('/repo'), [view]);

    const row = buildTaskRow(app, new RunLogCaches(app), readTaskRowSource(app, view));

    expect(row.next).toBeUndefined();
  });

  it('tells how to go on without a cancelled dependency', () => {
    const app = new FakeFactoryApp(new FactoryPaths('/nowhere'), [
      taskView('T-002', { status: 'awaiting_tasks', waitsFor: ['T-001', 'T-003'], ended: { cancelled: ['T-001'] } }),
    ]);

    const row = buildTaskRow(app, new RunLogCaches(app), readTaskRowSource(app, app.getTask('T-002')));

    expect(row.waiting).toBe('T-001 cancelled');

    expect(row.next).toEqual({
      kind: 'none',
      note: 'T-001 is cancelled, so it will never be done. To go on without it, run `fac queue after T-002 T-001 --remove`.',
    });
  });

  it('tells how to go on without a dependency that was split', () => {
    const app = new FakeFactoryApp(new FactoryPaths('/nowhere'), [
      taskView('T-002', { status: 'awaiting_tasks', waitsFor: ['T-001'], ended: { split: ['T-001'] } }),
    ]);

    const row = buildTaskRow(app, new RunLogCaches(app), readTaskRowSource(app, app.getTask('T-002')));

    expect(row.waiting).toBe('T-001 split');

    expect(row.next).toEqual({
      kind: 'none',
      note:
        'T-001 was split, so it will never be done. Run `fac queue after T-002 <part>` for each part to wait for. ' +
        'To go on without it, run `fac queue after T-002 T-001 --remove`.',
    });
  });

  it('takes the stages, persona and key file of an onboard task from the onboarding workflow', () => {
    const config = { ...tuiTestConfig(), personas: ShippedConfig.load().personas };
    const view = taskView('T-001', { status: 'running', stage: 'propose', kind: 'onboard' });
    const app = new FakeFactoryApp(new FactoryPaths('/nowhere'), [view], config);

    const row = buildTaskRow(app, new RunLogCaches(app), readTaskRowSource(app, view));

    expect(row.stages).toEqual(['scan', 'trial-checks', 'propose', 'apply', 'cleanup']);
    expect(row.persona).toEqual({ persona: 'onboarder', runner: 'claude' });
    expect(row.keyFile).toBe('onboarding.md');
  });

  it('finds the pull request a command run printed', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-row-'));
    const paths = new FactoryPaths(root);

    const run = {
      runId: 'p1',
      stage: 'pr',
      kind: 'command' as const,
      startedAt: '2026-01-01T10:00:00.000Z',
      logPath: 'runs/p1.jsonl',
    };

    const app = new FakeFactoryApp(paths, [taskView('T-001', { status: 'running', stage: 'plan', runs: [run] })]);
    fs.mkdirSync(path.join(paths.taskDir('T-001'), 'runs'), { recursive: true });
    fs.writeFileSync(path.join(paths.taskDir('T-001'), run.logPath), 'https://github.com/acme/app/pull/41\n');

    const found = buildTaskRow(app, new RunLogCaches(app), readTaskRowSource(app, app.getTask('T-001'))).pullRequest;

    fs.rmSync(root, { recursive: true, force: true });
    expect(found).toEqual({ number: 41, url: 'https://github.com/acme/app/pull/41', state: undefined });
  });
});

describe('buildTaskRow at a stage with several personas', () => {
  it('builds the row without a persona', async () => {
    const h = TastingWorkflow.harness();
    const task = await TastingWorkflow.failedTask(h);

    const row = buildTaskRow(h.app, new RunLogCaches(h.app), readTaskRowSource(h.app, h.app.getTask(task.id)));

    expect(row.stages).toEqual(['cook', 'taste', 'plate', 'serve']);
    expect(row.persona).toBeUndefined();
    expect(row.next).toEqual({ kind: 'resume', command: 'fac resume T-001' });
  });
});

describe('buildTaskRow over the shipped workflow', () => {
  const config = ShippedConfig.load();

  const cases = config.workflow.stages
    .map(stage => ({ stage: stage.name, listed: personaEntries(stage).map(entry => entry.persona) }))
    .filter(({ listed }) => listed.length > 0)
    .flatMap(stage => (['small', 'large'] as const).map(size => ({ ...stage, size })));

  it.each(cases)('names the persona of $stage at size $size only when the stage lists one', row => {
    const { stage, size, listed } = row;
    const view = taskView('T-001', { status: 'running', stage, size: { value: size, source: 'given' } });
    const app = new FakeFactoryApp(new FactoryPaths('/nowhere'), [view], config);

    const { persona } = buildTaskRow(app, new RunLogCaches(app), readTaskRowSource(app, view));

    expect(persona?.persona).toBe(listed.length === 1 ? listed[0] : undefined);
  });
});
