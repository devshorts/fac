import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFinished } from 'vitest';

import type { RunRecord } from '../../tasks/task-state.js';

import { FactoryPaths } from '../../paths/factory-paths.js';
import { NEW_SESSION_NOTE } from '../../tasks/new-session-note.js';
import { BriefFixture } from '../../testing/brief-fixture.js';
import { CapturingCliContext } from '../../testing/capturing-cli-context.js';
import { FakeFactoryApp, taskView } from '../../testing/fake-factory-app.js';
import { GateFixture } from '../../testing/gate-fixture.js';
import { RunTimes } from '../../testing/run-times.js';
import { TastingWorkflow } from '../../testing/tasting-workflow.js';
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
      io: { out: text => out.push(text), err: () => undefined, isOutClosed: () => false, isTerminal: false },
      raw: false,
    });

    printer.printLatest();

    expect(out).toEqual(['== review (skipped) run r2: rebase conflict at "pr": only the conflict fix is new']);
  });

  it('prints the time of each command log line that has one', () => {
    const run: RunRecord = {
      runId: 'r5',
      stage: 'pr',
      kind: 'command',
      startedAt: '2026-01-01T10:00:00.000Z',
      logPath: 'runs/r5.jsonl',
    };

    const app = new FakeFactoryApp(new FactoryPaths(root), [taskView('T-001', { status: 'done', runs: [run] })]);
    const log = path.join(app.paths.taskDir('T-001'), 'runs', 'r5.jsonl');
    fs.mkdirSync(path.dirname(log), { recursive: true });

    const lines = [
      { stream: 'stdout', text: 'pushed', at: '2026-01-01T10:00:07.000Z' },
      { stream: 'stderr', text: 'warning', at: '2026-01-01T10:00:09.000Z' },
      { stream: 'stdout', text: 'old line' },
    ];

    fs.writeFileSync(log, lines.map(line => `${JSON.stringify(line)}\n`).join(''));
    const context = new CapturingCliContext(app);

    new LogPrinter(app, 'T-001', { io: context.io, raw: false }).printLatest();

    expect(context.outLines).toEqual([
      '== pr (command) run r5',
      '10:00:07 pushed',
      '10:00:09 stderr: warning',
      'old line',
    ]);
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

  it('names the folder of a scope run', () => {
    const run: RunRecord = {
      runId: 'r5',
      stage: 'review',
      kind: 'persona',
      persona: 'reviewer',
      scope: 'a/b',
      startedAt: '2026-01-01T10:00:00.000Z',
    };

    const app = new FakeFactoryApp(new FactoryPaths(root), [taskView('T-001', { status: 'done', runs: [run] })]);
    const context = new CapturingCliContext(app);

    new LogPrinter(app, 'T-001', { io: context.io, raw: false }).printLatest();

    expect(context.outLines).toEqual(['== review (persona reviewer for a/b) run r5, model default']);
  });

  it('follows past a skipped run without reprinting it', async () => {
    const views = [taskView('T-001', { status: 'running', runs: [SKIPPED_RUN] })];
    const app = new FakeFactoryApp(new FactoryPaths(root), views);
    const out: string[] = [];

    const printer = new LogPrinter(app, 'T-001', {
      io: { out: text => out.push(text), err: () => undefined, isOutClosed: () => false, isTerminal: false },
      raw: false,
    });

    let polls = 0;

    await printer.follow(() => {
      polls += 1;
      if (polls === 2) {
        views[0] = taskView('T-001', { status: 'done', runs: [SKIPPED_RUN] });
      }

      return Promise.resolve('rescan' as const);
    });

    expect(polls).toBe(2);
    expect(out).toEqual(['== plan (skipped) run r2: size small is not in [medium, large]', '-- T-001 is done']);
  });
});

describe('LogPrinter whose reader went away', () => {
  it.each([
    { following: 'a task', view: taskView('T-001', { status: 'running' }) },
    {
      following: 'a brief update',
      view: taskView('T-001', { status: 'ready', briefChat: { status: 'updating', runs: [] } }),
    },
  ])('stops following $following', async ({ view }) => {
    const app = new FakeFactoryApp(new FactoryPaths('/repo'), [view]);
    let polls = 0;
    const io = { out: () => undefined, err: () => undefined, isOutClosed: () => polls === 2, isTerminal: false };

    await new LogPrinter(app, 'T-001', { io, raw: false }).follow(() => {
      polls += 1;

      return polls > 2 ? Promise.reject(new Error('still following')) : Promise.resolve('changed' as const);
    });

    expect(polls).toBe(2);
  });
});

describe('LogPrinter on a held task', () => {
  it('stops and says how to talk and how to go on', async () => {
    const app = new FakeFactoryApp(new FactoryPaths('/repo'), [
      taskView('T-001', { status: 'brainstorming', stage: 'cook', note: 'Approving ships.' }),
    ]);

    const context = new CapturingCliContext(app);

    await new LogPrinter(app, 'T-001', { io: context.io, raw: false }).follow(() => Promise.resolve('rescan' as const));

    expect(context.outLines.at(-1)).toBe(
      '-- T-001 is brainstorming: Held at cook, where no agent has a session to talk to. Go on with ' +
        '`fac brainstorm T-001 --off`.'
    );
  });
});

/** A tasting task whose runs write real log files; the test moves it on between two polls of `fac logs --follow`. */
class FollowedTasting {
  readonly context: CapturingCliContext;
  private readonly app: FakeFactoryApp;
  private runs: RunRecord[] = [];

  constructor() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-log-printer-'));

    onTestFinished(() => {
      fs.rmSync(root, { recursive: true, force: true });
    });

    this.app = new FakeFactoryApp(new FactoryPaths(root), [taskView('T-001', { status: 'running' })]);
    this.context = new CapturingCliContext(this.app);
  }

  static header(runId: string): string {
    const [stage = '', persona] = runId.split('-');

    return persona === undefined
      ? `== ${stage} (command) run ${runId}`
      : `== ${stage} (persona ${persona}) run ${runId}, model default`;
  }

  /** Runs one step between two polls, then settles the task. */
  async follow(...steps: (() => void)[]): Promise<string[]> {
    const printer = new LogPrinter(this.app, 'T-001', { io: this.context.io, raw: true });

    await printer.follow(() => {
      const step = steps.shift();
      if (step === undefined) {
        this.show('done');
      } else {
        step();
      }

      return Promise.resolve('rescan' as const);
    });

    return this.context.outLines;
  }

  /** Starts a run named `<stage>-<persona>`, or `<stage>` for a command. */
  start(...runIds: string[]): void {
    const started = runIds.map(runId => {
      const [stage = '', persona] = runId.split('-');
      const round = persona === undefined ? undefined : 1;

      return RunTimes.run({ stage, persona, round, runId, from: 0, logPath: `${runId}.jsonl` });
    });

    this.runs = [...this.runs, ...started];
    this.show('running');
  }

  write(runId: string, ...lines: string[]): void {
    const file = path.join(this.app.paths.taskDir('T-001'), `${runId}.jsonl`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, lines.map(line => `${line}\n`).join(''));
  }

  private show(status: 'done' | 'running'): void {
    this.app.replaceView(taskView('T-001', { status, runs: this.runs }));
  }
}

describe('LogPrinter on a stage with several personas', () => {
  const { header } = FollowedTasting;
  const [salt, heat, sour] = ['taste-salt', 'taste-heat', 'taste-sour'] as const;

  it('prints every run of the latest round', async () => {
    const h = TastingWorkflow.harness();
    const task = await TastingWorkflow.failedTask(h);
    const context = new CapturingCliContext(h.app);

    new LogPrinter(h.app, task.id, { io: context.io, raw: false }).printLatest();

    expect(context.outLines).toEqual([
      expect.stringMatching(/^== taste \(persona salt\) run /),
      expect.stringContaining('Tasted.'),
      expect.stringMatching(/^== taste \(persona heat\) run /),
      expect.stringContaining('Tasted.'),
      expect.stringMatching(/^== taste \(persona sour\) run /),
      expect.stringContaining('sour notes'),
    ]);
  });

  it('follows every run of a round and names the run at each switch', async () => {
    const tasting = new FollowedTasting();
    tasting.start(salt, heat, sour);

    const printed = await tasting.follow(
      () => {
        tasting.write(salt, 'salt 1', 'salt 2');
      },
      () => {
        tasting.write(salt, 'salt 3');
      },
      () => {
        tasting.write(heat, 'heat 1');
      },
      () => {
        tasting.write(salt, 'salt 4');
        tasting.write(sour, 'sour 1');
      }
    );

    expect(printed).toEqual([
      ...[salt, heat, sour].map(header),
      ...[header(salt), 'salt 1', 'salt 2', 'salt 3'],
      ...[header(heat), 'heat 1'],
      ...[header(salt), 'salt 4'],
      ...[header(sour), 'sour 1'],
      '-- T-001 is done',
    ]);
  });

  it('prints the last lines of a round the task has left', async () => {
    const tasting = new FollowedTasting();
    tasting.start(salt, heat);

    const printed = await tasting.follow(() => {
      tasting.write(salt, 'salt 1');
      tasting.start('plate');
      tasting.write('plate', 'plated');
    });

    expect(printed).toEqual([
      ...[salt, heat].map(header),
      ...[header(salt), 'salt 1'],
      ...[header('plate'), 'plated'],
      '-- T-001 is done',
    ]);
  });

  it('does not reprint a round that becomes the latest again', async () => {
    const tasting = new FollowedTasting();
    const late = 'taste-salt-late';
    tasting.start(salt, heat);
    tasting.write(heat, 'heat 1');

    const printed = await tasting.follow(
      () => {
        tasting.start('plate');
      },
      () => {
        tasting.start(late);
        tasting.write(late, 'salt again');
      }
    );

    expect(printed).toEqual([
      header(salt),
      ...[header(heat), 'heat 1'],
      header('plate'),
      ...[header(late), 'salt again'],
      '-- T-001 is done',
    ]);
  });
});

describe('LogPrinter after a missing session', () => {
  it('prints that the run started a new session', async () => {
    const h = GateFixture.harness();

    onTestFinished(() => h.dispose());

    const task = await GateFixture.awaitingTask(h, {});
    h.app.reply(task.id, 'use Redis', 'cli');
    h.runner.enqueue({ resumeFailure: 'session-missing', turns: [] }, GateFixture.synthRun());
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

    await logs.follow(async () => {
      await f.laterInstant();

      return 'changed';
    });

    await updating;

    expect(context.outLines).toEqual([...reply(f), '-- T-001: the brief update ended']);
  });

  it('returns with the reason when the update fails', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    const { context, printer: logs } = printer(f);
    f.h.runner.enqueue({ turns: [{ text: 'Added SSO.' }], exitCode: 2 });
    await f.talk(task.id, 'Support SSO too.');

    await logs.follow(() => Promise.resolve('rescan' as const));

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

      return Promise.resolve(polls <= 12 ? 'changed' : 'rescan');
    });

    expect(polls).toBe(22);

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

      return Promise.resolve('rescan' as const);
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
