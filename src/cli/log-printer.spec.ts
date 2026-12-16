import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFinished } from 'vitest';

import type { RunRecord } from '../tasks/task-state.js';

import { NEW_SESSION_NOTE } from '../engine/driver-judged-persona-runs.js';
import { FactoryPaths } from '../paths/factory-paths.js';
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
