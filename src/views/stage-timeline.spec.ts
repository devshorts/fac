import { describe, expect, it } from 'vitest';

import type { InboxEvent, RunRecord, TaskStatus } from '../tasks/task-state.js';

import { taskView, type TaskViewOptions } from '../testing/fake-factory-app.js';
import { RunTimes } from '../testing/run-times.js';
import { type TastingOptions, TastingWorkflow } from '../testing/tasting-workflow.js';
import { buildStageTimeline, type StageTimeline, type StageTiming } from './stage-timeline.js';
import { taskStats } from './task-stats.js';

interface Scene extends Partial<TaskViewOptions> {
  readonly runs: RunRecord[];
  readonly events?: readonly InboxEvent[];
  readonly workflow?: TastingOptions;
  /** Seconds; see RunTimes. */
  readonly now?: number;
}

const { run, iso } = RunTimes;

/** The timeline of a task in the cook, taste, plate, serve workflow. */
function timelineOf({ events = [], workflow, now = 1000, ...task }: Scene): StageTimeline {
  return buildStageTimeline({
    view: taskView('T-001', { status: 'running', stage: 'taste', ...task }),
    config: new TastingWorkflow(workflow).config(),
    events,
    now: RunTimes.at(now),
  });
}

function stageOf(timeline: StageTimeline, name: string): StageTiming {
  const stage = timeline.stages.find(candidate => candidate.stage === name);
  if (stage === undefined) {
    throw new Error(`no stage ${name}`);
  }

  return stage;
}

function tasted(persona: string, [from, to]: readonly [number, number], record: Partial<RunRecord> = {}): RunRecord {
  return run({ stage: 'taste', persona, round: 1, verdict: 'pass', sessionId: `${persona}-1`, from, to, ...record });
}

const COOKED = run({ stage: 'cook', persona: 'chef', from: 0, to: 60 });

describe('buildStageTimeline stages', () => {
  it("lists the stages of the task's size in order", () => {
    const config = new TastingWorkflow().config();

    const stages = config.workflow.stages.map(stage =>
      stage.name === 'plate' ? { ...stage, sizes: ['large'] } : stage
    );

    const timeline = buildStageTimeline({
      view: taskView('T-001', { status: 'running', stage: 'cook', size: { value: 'small', source: 'given' } }),
      config: { ...config, workflow: { ...config.workflow, stages } as typeof config.workflow },
      events: [],
      now: RunTimes.at(0),
    });

    expect(timeline.stages.map(({ stage, state, wallMs, runCount }) => ({ stage, state, wallMs, runCount }))).toEqual([
      { stage: 'cook', state: 'current', wallMs: undefined, runCount: 0 },
      { stage: 'taste', state: 'future', wallMs: undefined, runCount: 0 },
      { stage: 'serve', state: 'future', wallMs: undefined, runCount: 0 },
    ]);

    expect(timeline).toMatchObject({ workingMs: 0, waitingMs: 0 });
  });

  it('counts setup and before-gate runs in the time and the run count, and leaves skipped runs out', () => {
    const timeline = timelineOf({
      stage: 'cook',
      runs: [
        run({ stage: 'cook', kind: 'setup', from: 0, to: 10 }),
        run({ stage: 'cook', kind: 'skipped', from: 10, to: 10 }),
        run({ stage: 'cook', persona: 'chef', from: 10, to: 40 }),
        run({ stage: 'cook', kind: 'before-gate', from: 40, to: 45 }),
      ],
    });

    const cook = stageOf(timeline, 'cook');

    expect(cook).toMatchObject({ wallMs: 45_000, runCount: 3 });

    expect(cook.runs.map(({ kind, durationMs }) => ({ kind, durationMs }))).toEqual([
      { kind: 'setup', durationMs: 10_000 },
      { kind: 'persona', durationMs: 30_000 },
      { kind: 'before-gate', durationMs: 5000 },
    ]);
  });
});

describe('buildStageTimeline usage', () => {
  it('has the usage taskStats gives each stage and the task, over every run and loop', () => {
    const runs = [
      run({ stage: 'cook', persona: 'chef', from: 0, to: 10, costUsd: 0.5, inputTokens: 100 }),
      tasted('salt', [10, 20], { costUsd: 0.25, verdict: 'fail' }),
      run({ stage: 'cook', persona: 'chef', from: 20, to: 30, costUsd: 1, inputTokens: 50, cacheReadTokens: 7 }),
      run({ stage: 'taste', persona: 'salt', from: 30 }),
    ];

    const timeline = timelineOf({ runs });

    const stats = taskStats(taskView('T-001', { status: 'running', stage: 'taste', runs }).task, []);

    expect(stats.stages.map(({ stage, usage }) => [stage, usage])).toEqual(
      ['cook', 'taste'].map(name => [name, stageOf(timeline, name).usage])
    );

    expect(stageOf(timeline, 'cook').usage).toEqual({ costUsd: 1.5, inputTokens: 150, cacheReadTokens: 7 });
    expect(stageOf(timeline, 'plate').usage).toEqual({});
    expect(timeline.usage).toEqual(stats.total.usage);
  });
});

describe('buildStageTimeline models', () => {
  it('lists the models a stage ran on, and none for a stage that has not run', () => {
    const runs = [
      run({ stage: 'cook', persona: 'chef', from: 0, to: 10, model: 'opus' }),
      tasted('salt', [10, 20], { verdict: 'fail' }),
      run({ stage: 'cook', persona: 'chef', from: 20, to: 30, model: 'sonnet', effort: 'low' }),
    ];

    const timeline = timelineOf({ runs });

    expect(['cook', 'taste', 'plate'].map(name => stageOf(timeline, name).models)).toEqual([
      ['opus', 'sonnet (low)'],
      ['default'],
      [],
    ]);
  });
});

describe('buildStageTimeline time', () => {
  it('counts overlapping runs once', () => {
    const timeline = timelineOf({ runs: [tasted('salt', [0, 60]), tasted('heat', [30, 90])] });

    const taste = stageOf(timeline, 'taste');

    expect(taste.wallMs).toBe(90_000);

    expect(taste.runs.map(({ durationMs, addedMs }) => ({ durationMs, addedMs }))).toEqual([
      { durationMs: 60_000, addedMs: 60_000 },
      { durationMs: 60_000, addedMs: 30_000 },
    ]);

    expect(timeline.workingMs).toBe(90_000);
  });

  it('grows a run in progress with the clock and nothing else', () => {
    const scene = { runs: [COOKED, run({ stage: 'taste', persona: 'salt', round: 1, from: 100 })] };

    const before = timelineOf({ ...scene, now: 130 });
    const after = timelineOf({ ...scene, now: 190 });

    expect(stageOf(before, 'taste')).toMatchObject({ wallMs: 30_000, runs: [{ state: 'running', addedMs: 30_000 }] });
    expect(stageOf(after, 'taste')).toMatchObject({ wallMs: 90_000, runs: [{ state: 'running', addedMs: 90_000 }] });
    expect(after).toMatchObject({ workingMs: before.workingMs + 60_000, waitingMs: before.waitingMs });
    expect(stageOf(after, 'cook')).toEqual(stageOf(before, 'cook'));
  });

  it.each<{ name: string; task: Partial<TaskViewOptions>; later: RunRecord[]; wallMs: number }>([
    {
      name: 'no driver since',
      task: { stale: true, updatedAt: iso(160) },
      later: [],
      wallMs: 60_000,
    },
    {
      name: 'no driver since, and nothing written after the start',
      task: { stale: true, updatedAt: iso(90) },
      later: [],
      wallMs: 0,
    },
    {
      name: 'a new driver before its first run',
      task: { driverStartedAt: iso(500), updatedAt: iso(500) },
      later: [],
      wallMs: 0,
    },
    {
      name: 'a new driver that started the round again',
      task: { driverStartedAt: iso(500), updatedAt: iso(510) },
      later: [run({ stage: 'taste', persona: 'salt', round: 2, from: 510, to: 520, verdict: 'pass' })],
      wallMs: 10_000,
    },
    {
      name: 'a new driver that runs setup',
      task: { driverStartedAt: iso(500), updatedAt: iso(510) },
      later: [run({ stage: 'taste', kind: 'setup', from: 510, to: 515 })],
      wallMs: 5000,
    },
  ])('stops a run its driver left open: $name', ({ task, later, wallMs }) => {
    const open = run({ stage: 'taste', persona: 'salt', round: 1, from: 100 });

    const taste = stageOf(timelineOf({ ...task, runs: [COOKED, open, ...later] }), 'taste');

    expect(taste.wallMs).toBe(wallMs);
    expect(taste.runs[0]?.state).toBe('stopped');
  });

  it.each<{ name: string; task: Partial<TaskViewOptions>; waited: number }>([
    { name: 'at a gate', task: { status: 'awaiting_gate' }, waited: 60_000 },
    { name: 'paused', task: { status: 'paused' }, waited: 60_000 },
    { name: 'done', task: { status: 'done', stage: 'serve', updatedAt: iso(100) }, waited: 0 },
    { name: 'cancelled', task: { status: 'cancelled', updatedAt: iso(100) }, waited: 0 },
  ])('splits working and waiting: $name', ({ task, waited }) => {
    const runs = [COOKED, tasted('salt', [80, 100])];

    const before = timelineOf({ ...task, runs, now: 200 });
    const after = timelineOf({ ...task, runs, now: 260 });

    expect(before.workingMs).toBe(80_000);
    expect(after.workingMs).toBe(80_000);
    expect(after.waitingMs - before.waitingMs).toBe(waited);
    expect(before.waitingMs).toBe(waited === 0 ? 20_000 : 120_000);
  });

  it('adds no time to a finished task while a message to it runs', () => {
    const runs = [COOKED, run({ stage: 'cook', persona: 'chef', from: 110 })];
    const scene = { status: 'done' as const, stage: 'serve', driverAlive: true, updatedAt: iso(110), runs };

    const timeline = timelineOf({ ...scene, now: 500 });

    expect(timeline).toMatchObject({ workingMs: 60_000, waitingMs: 50_000 });
    expect(stageOf(timeline, 'cook').runs.at(-1)).toMatchObject({ state: 'running', durationMs: 390_000, addedMs: 0 });
  });
});

describe('buildStageTimeline send-backs', () => {
  it('counts a rebase conflict in a command stage for that stage, across skipped stages', () => {
    const timeline = timelineOf({
      stage: 'plate',
      runs: [
        COOKED,
        tasted('salt', [60, 70]),
        run({ stage: 'plate', from: 70, to: 75, exitCode: 1 }),
        run({ stage: 'cook', persona: 'chef', from: 80, to: 90 }),
        run({ stage: 'taste', kind: 'skipped', from: 90, to: 90 }),
        run({ stage: 'plate', from: 91, to: 92 }),
      ],
    });

    expect(timeline.stages.map(({ sendBacks }) => sendBacks)).toEqual([0, 0, 1, 0]);
    expect(stageOf(timeline, 'cook').runs.map(({ afterSendBack }) => afterSendBack)).toEqual([false, true]);
    expect(stageOf(timeline, 'plate').runs.map(({ afterSendBack }) => afterSendBack)).toEqual([false, false]);
  });
});

describe('buildStageTimeline agents', () => {
  it('gives each persona of the current stage a row', () => {
    const runs = [
      COOKED,
      tasted('salt', [60, 70]),
      tasted('heat', [70, 90], { verdict: 'fail' }),
      run({ stage: 'taste', persona: 'sour', round: 1, from: 90 }),
    ];

    const tasting = timelineOf({ runs, now: 95 });
    const plating = timelineOf({ stage: 'plate', runs: runs.slice(0, 3), now: 95 });

    expect(stageOf(tasting, 'taste').agents).toEqual([
      { persona: 'salt', wallMs: 10_000, state: 'passed' },
      { persona: 'heat', wallMs: 20_000, state: 'failed' },
      { persona: 'sour', wallMs: 5000, state: 'running' },
    ]);

    expect(stageOf(tasting, 'cook').agents).toEqual([]);

    expect(plating.stages.flatMap(({ agents }) => agents)).toEqual([
      { persona: 'salt', wallMs: 10_000, state: 'passed' },
      { persona: 'heat', wallMs: 20_000, state: 'failed' },
      { persona: 'sour', wallMs: undefined, state: 'waiting' },
    ]);
  });

  it('keeps the rows of a done stage', () => {
    const runs = [
      COOKED,
      tasted('salt', [60, 70]),
      tasted('heat', [70, 90], { verdict: 'fail' }),
      tasted('sour', [90, 95], { exitCode: null }),
    ];

    const taste = stageOf(timelineOf({ stage: 'plate', runs, now: 100 }), 'taste');

    expect(taste.agents).toEqual([
      { persona: 'salt', wallMs: 10_000, state: 'passed' },
      { persona: 'heat', wallMs: 20_000, state: 'failed' },
      { persona: 'sour', wallMs: 5000, state: 'stopped' },
    ]);

    expect(taste.wallMs).toBe(35_000);
    expect(taste.runs.map(({ persona }) => persona)).toEqual(['salt', 'heat', 'sour']);
  });

  it('has no rows for a done stage with one persona', () => {
    const plating = timelineOf({ stage: 'plate', runs: [COOKED, tasted('salt', [60, 70])], now: 100 });

    const saltOnly = timelineOf({
      stage: 'plate',
      workflow: { entries: { heat: { sizes: ['large'] }, sour: { sizes: ['large'] } } },
      size: { value: 'small', source: 'given' },
      runs: [COOKED, tasted('salt', [60, 70])],
      now: 100,
    });

    expect(stageOf(plating, 'cook').agents).toEqual([]);
    expect(stageOf(saltOnly, 'taste').agents).toEqual([]);
  });

  it('keeps the rows of a stage sent back to before it', () => {
    const firstRound = [
      COOKED,
      tasted('salt', [60, 70]),
      tasted('heat', [70, 90], { verdict: 'fail' }),
      run({ stage: 'cook', persona: 'chef', from: 90, to: 100 }),
    ];

    const secondRound = [...firstRound, tasted('salt', [100, 115], { round: 2, sessionId: 'salt-2' })];

    const sentBack = stageOf(timelineOf({ stage: 'cook', runs: firstRound, now: 100 }), 'taste');
    const tastedAgain = stageOf(timelineOf({ stage: 'plate', runs: secondRound, now: 120 }), 'taste');

    expect(sentBack.state).toBe('future');

    expect(sentBack.agents).toEqual([
      { persona: 'salt', wallMs: 10_000, state: 'passed' },
      { persona: 'heat', wallMs: 20_000, state: 'failed' },
      { persona: 'sour', wallMs: undefined, state: 'waiting' },
    ]);

    expect(tastedAgain.agents).toEqual([
      { persona: 'salt', wallMs: 25_000, state: 'passed' },
      { persona: 'heat', wallMs: 20_000, state: 'waiting' },
      { persona: 'sour', wallMs: undefined, state: 'waiting' },
    ]);
  });

  it('has no rows for a future stage that never ran', () => {
    const timeline = timelineOf({ stage: 'cook', runs: [] });

    expect(stageOf(timeline, 'taste').agents).toEqual([]);
  });

  it('leaves out a persona the size excludes on a done stage', () => {
    const timeline = timelineOf({
      stage: 'plate',
      workflow: { entries: { sour: { sizes: ['large'] } } },
      size: { value: 'small', source: 'given' },
      runs: [COOKED, tasted('salt', [60, 70]), tasted('heat', [70, 90])],
      now: 100,
    });

    expect(stageOf(timeline, 'taste').agents.map(({ persona }) => persona)).toEqual(['salt', 'heat']);
  });

  it('lists personas that have not started', () => {
    const timeline = timelineOf({
      workflow: { entries: { sour: { sizes: ['large'] } } },
      size: { value: 'small', source: 'given' },
      runs: [COOKED, run({ stage: 'taste', kind: 'setup', from: 60, to: 61 })],
    });

    expect(stageOf(timeline, 'taste').agents).toEqual([
      { persona: 'salt', wallMs: undefined, state: 'waiting' },
      { persona: 'heat', wallMs: undefined, state: 'waiting' },
    ]);
  });

  it('keeps a persona its size now excludes once it ran in the round', () => {
    const timeline = timelineOf({
      workflow: { entries: { salt: { sizes: ['large'] } } },
      size: { value: 'small', source: 'signal' },
      runs: [tasted('salt', [0, 10])],
    });

    expect(stageOf(timeline, 'taste').agents.map(({ persona, state }) => [persona, state])).toEqual([
      ['salt', 'passed'],
      ['heat', 'waiting'],
      ['sour', 'waiting'],
    ]);
  });

  it('shows the latest round, with the time of every round', () => {
    const timeline = timelineOf({
      runs: [
        tasted('salt', [0, 10]),
        tasted('heat', [10, 20], { verdict: 'fail' }),
        run({ stage: 'cook', persona: 'chef', from: 20, to: 30 }),
        tasted('salt', [30, 45], { round: 2, sessionId: 'salt-2' }),
      ],
    });

    expect(stageOf(timeline, 'taste').agents).toEqual([
      { persona: 'salt', wallMs: 25_000, state: 'passed' },
      { persona: 'heat', wallMs: 10_000, state: 'waiting' },
      { persona: 'sour', wallMs: undefined, state: 'waiting' },
    ]);
  });

  it('has no rows for a stage where one persona fits the size', () => {
    const timeline = timelineOf({
      workflow: { entries: { heat: { sizes: ['large'] }, sour: { sizes: ['large'] } } },
      size: { value: 'small', source: 'given' },
      runs: [tasted('salt', [0, 10])],
    });

    expect(stageOf(timeline, 'taste').agents).toEqual([]);
  });

  it.each<{ name: string; status: TaskStatus; chat: Partial<RunRecord>; to?: number; state: string; wallMs: number }>([
    { name: 'a late message after a pass', status: 'running', chat: {}, to: 25, state: 'passed', wallMs: 15_000 },
    { name: 'a chat on a blocked stage', status: 'blocked', chat: {}, to: 25, state: 'passed', wallMs: 15_000 },
    { name: 'a chat that exits 1', status: 'blocked', chat: { exitCode: 1 }, to: 25, state: 'passed', wallMs: 15_000 },
    { name: 'a live chat', status: 'running', chat: {}, state: 'running', wallMs: 20_000 },
  ])('keeps the result of a persona that is messaged later: $name', ({ status, chat, to, state, wallMs }) => {
    const message = run({ stage: 'taste', persona: 'salt', round: 1, sessionId: 'salt-1', from: 20, to, ...chat });
    const heat = tasted('heat', [10, 20], { verdict: 'fail' });

    const timeline = timelineOf({ status, runs: [tasted('salt', [0, 10]), heat, message], now: 30 });

    expect(stageOf(timeline, 'taste').agents).toEqual([
      { persona: 'salt', wallMs, state },
      { persona: 'heat', wallMs: 10_000, state: 'failed' },
      { persona: 'sour', wallMs: undefined, state: 'waiting' },
    ]);
  });

  it('keeps a root and a scope run of one persona apart', () => {
    const timeline = timelineOf({
      workflow: { entries: { heat: { sizes: ['large'] }, sour: { sizes: ['large'] } } },
      size: { value: 'small', source: 'given' },
      runs: [tasted('salt', [0, 10]), tasted('salt', [0, 30], { scope: 'a/b', verdict: 'fail', sessionId: 'salt-a' })],
    });

    expect(stageOf(timeline, 'taste').agents).toEqual([
      { persona: 'salt', wallMs: 10_000, state: 'passed' },
      { persona: 'salt', scope: 'a/b', wallMs: 30_000, state: 'failed' },
    ]);
  });

  it('judges a reply at the gate by its own result', () => {
    const reply = tasted('salt', [50, 60], { round: 2, verdict: undefined });

    const timeline = timelineOf({ runs: [tasted('salt', [0, 10]), reply] });

    expect(stageOf(timeline, 'taste').agents[0]).toMatchObject({ persona: 'salt', state: 'failed' });
  });
});
