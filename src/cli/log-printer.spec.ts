import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFinished } from 'vitest';

import type { RunRecord } from '../tasks/task-state.js';

import { NEW_SESSION_NOTE } from '../engine/driver-judged-persona-runs.js';
import { FactoryPaths } from '../paths/factory-paths.js';
import { BriefFixture } from '../testing/brief-fixture.js';
import { CapturingCliContext } from '../testing/capturing-cli-context.js';
import { FakeFactoryApp, taskView } from '../testing/fake-factory-app.js';
import { GateFixture } from '../testing/gate-fixture.js';
import { TastingWorkflow } from '../testing/tasting-workflow.js';
import { LogPrinter } from './log-printer.js';

const SKIPPED_RUN: RunRecord = {
  runId: 'r2',
  stage: 'plan',
  kind: 'skipped',
  startedAt: '2026-01-01T10:00:00.000Z',
  endedAt: '2026-01-01T10:00:00.000Z',
  skipReason: 'size small is not in [medium, large]',
};

describe('LogPrinter', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-log-printer-'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('prints why a conflict fix skipped the latest run', () => {
    const skipReason = 'rebase conflict at "pr": only the conflict fix is new';
    const views = [taskView('T-001', { status: 'done', runs: [{ ...SKIPPED_RUN, stage: 'review', skipReason }] })];
    const app = new FakeFactoryApp(new FactoryPaths(root), views);
    const out: string[] = [];

    const printer = new LogPrinter(app, 'T-001', {
      io: { out: text => out.push(text), err: () => undefined, isTerminal: false },
      raw: false,
    });

    printer.printLatest();

    expect(out).toEqual(['== review (skipped) run r2: rebase conflict at "pr": only the conflict fix is new']);
  });

  it('names the model and effort of a persona run', () => {
    const run: RunRecord = {
      runId: 'r4',
      stage: 'build',
      kind: 'persona',
      persona: 'builder',
      model: 'sonnet',
      effort: 'low',
      startedAt: '2026-01-01T10:00:00.000Z',
    };

    const app = new FakeFactoryApp(new FactoryPaths(root), [taskView('T-001', { status: 'done', runs: [run] })]);
    const context = new CapturingCliContext(app);

    new LogPrinter(app, 'T-001', { io: context.io, raw: false }).printLatest();

    expect(context.outLines).toEqual(['== build (persona builder) run r4, model sonnet (low)']);
  });

  it('follows past a skipped run without reprinting it', async () => {
    const views = [taskView('T-001', { status: 'running', runs: [SKIPPED_RUN] })];
    const app = new FakeFactoryApp(new FactoryPaths(root), views);
    const out: string[] = [];

    const printer = new LogPrinter(app, 'T-001', {
      io: { out: text => out.push(text), err: () => undefined, isTerminal: false },
      raw: false,
    });

    let polls = 0;

    await printer.follow(() => {
      polls += 1;
      if (polls === 2) {
        views[0] = taskView('T-001', { status: 'done', runs: [SKIPPED_RUN] });
      }

      return Promise.resolve();
    });

    expect(polls).toBe(2);
    expect(out).toEqual(['== plan (skipped) run r2: size small is not in [medium, large]', '-- T-001 is done']);
  });
});

describe('LogPrinter on a stage with several personas', () => {
  it('prints the log of the last persona that ran', async () => {
    const h = TastingWorkflow.harness();
    const task = await TastingWorkflow.failedTask(h);
    const context = new CapturingCliContext(h.app);

    new LogPrinter(h.app, task.id, { io: context.io, raw: false }).printLatest();

    expect(context.outLines[0]).toContain('== taste (persona sour)');
    expect(context.output).toContain('sour notes');
  });
});

describe('LogPrinter after a missing session', () => {
  it('prints that the run started a new session', async () => {
    const h = GateFixture.harness();

    onTestFinished(() => h.dispose());

    const task = await GateFixture.awaitingTask(h, {});
    h.app.reply(task.id, 'use Redis', 'cli');
    h.runner.enqueue({ sessionMissing: true, turns: [] }, GateFixture.synthRun());
    await h.drive(task.id);
    const context = new CapturingCliContext(h.app);

    new LogPrinter(h.app, task.id, { io: context.io, raw: false }).printLatest();

    expect(context.output).toContain(NEW_SESSION_NOTE);
  });
});

describe('LogPrinter on the brief update of a queued task', () => {
  function reply(f: BriefFixture): string[] {
    return [
      `== brief (persona brief-editor) run ${f.chat('T-001').runs[0]?.runId}, model default`,
      '{"text":"Added SSO."}',
    ];
  }

  function printer(f: BriefFixture): { context: CapturingCliContext; printer: LogPrinter } {
    const context = new CapturingCliContext(f.h.app);

    return { context, printer: new LogPrinter(f.h.app, 'T-001', { io: context.io, raw: false }) };
  }

  it('prints the reply and returns when the update ends', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    const { context, printer: logs } = printer(f);
    f.h.runner.enqueue(BriefFixture.answer('Added SSO.', { during: () => f.laterInstant() }));

    const updating = f.talk(task.id, 'Support SSO too.');
    await logs.follow(() => f.laterInstant());
    await updating;

    expect(context.outLines).toEqual([...reply(f), '-- T-001: the brief update ended']);
  });

  it('returns with the reason when the update fails', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    const { context, printer: logs } = printer(f);
    f.h.runner.enqueue({ turns: [{ text: 'Added SSO.' }], exitCode: 2 });
    await f.talk(task.id, 'Support SSO too.');

    await logs.follow(() => Promise.resolve());

    expect(context.outLines).toEqual([
      ...reply(f),
      '-- T-001: the brief update failed: the brief agent exited with code 2',
    ]);
  });

  it('returns when no agent picks the message up', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    const { context, printer: logs } = printer(f);
    f.h.app.say(task.id, 'Support SSO too.');
    let polls = 0;

    await logs.follow(() => {
      polls += 1;

      return Promise.resolve();
    });

    expect(polls).toBe(10);

    expect(context.outLines).toEqual([
      '-- T-001: no agent has read the message yet; see .factory/tasks/T-001/driver.log',
    ]);
  });

  it('returns when the update ends even if the task has started', async () => {
    const f = new BriefFixture();
    f.queued();

    const app = new FakeFactoryApp(f.h.repo.paths, [
      taskView('T-001', { status: 'ready', briefChat: { status: 'updating', runs: [] } }),
    ]);

    const context = new CapturingCliContext(app);

    await new LogPrinter(app, 'T-001', { io: context.io, raw: false }).follow(() => {
      app.replaceView(taskView('T-001', { status: 'running', briefChat: { status: 'idle', runs: [] } }));

      return Promise.resolve();
    });

    expect(context.outLines).toEqual(['-- T-001: the brief update ended']);
  });

  it('prints the last brief run of a task that has no run of its own', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    const { context, printer: logs } = printer(f);
    f.h.runner.enqueue(BriefFixture.answer('Added SSO.'));
    await f.talk(task.id, 'Support SSO too.');

    logs.printLatest();

    expect(context.outLines).toEqual(reply(f));
  });
});
