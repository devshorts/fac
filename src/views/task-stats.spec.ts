import { describe, expect, it } from 'vitest';

import type { RunRecord, TaskState } from '../tasks/task-state.js';

import { EngineFixtures } from '../testing/engine-fixtures.js';
import {
  costLabel,
  factoryStats,
  median,
  runWallMs,
  statsRows,
  taskStats,
  timeToMergeMs,
  tokensLabel,
} from './task-stats.js';

const CREATED = '2026-02-01T10:00:00.000Z';
const MINUTE = 60_000;

function at(minutes: number): string {
  return new Date(Date.parse(CREATED) + minutes * MINUTE).toISOString();
}

/** A finished run from minute `from` to minute `to` after CREATED. */
function ranFor(
  stage: string,
  [from, to]: readonly [from: number, to: number],
  extra: Partial<RunRecord> = {}
): RunRecord {
  return EngineFixtures.run({ stage, runId: `${stage}-${from}`, startedAt: at(from), endedAt: at(to), ...extra });
}

function task(runs: RunRecord[], overrides: Partial<TaskState> = {}): TaskState {
  return EngineFixtures.task({ createdAt: CREATED, runs, ...overrides });
}

describe('runWallMs', () => {
  it('prefers durationMs', () => {
    expect(runWallMs(ranFor('plan', [0, 5], { durationMs: 1234 }))).toBe(1234);
  });

  it('clamps legacy wall time and skips unparseable timestamps', () => {
    const backwards = ranFor('plan', [5, 2]);
    const garbage = EngineFixtures.run({ stage: 'plan', runId: 'g', startedAt: 'garbage', endedAt: at(3) });

    expect(runWallMs(backwards)).toBe(0);
    expect(runWallMs(garbage)).toBeUndefined();
    expect(Number.isFinite(taskStats(task([backwards, garbage]), ['plan']).total.wallMs)).toBe(true);
  });

  it('is undefined for a run still in progress', () => {
    expect(runWallMs(EngineFixtures.run({ stage: 'plan', startedAt: at(0) }))).toBeUndefined();
  });
});

describe('taskStats', () => {
  it('leaves skipped stages out of the stats', () => {
    const skipped = ranFor('plan', [1, 1], {
      kind: 'skipped',
      logPath: undefined,
      skipReason: 'size small is not in [large]',
    });

    const stats = taskStats(task([ranFor('intake', [0, 1]), skipped, ranFor('build', [1, 3])]), [
      'intake',
      'plan',
      'build',
    ]);

    expect(stats.stages.map(stage => stage.stage)).toEqual(['intake', 'build']);
    expect(stats.total.runs).toBe(2);
  });

  it('treats runs without usage as absent, not zero', () => {
    const stats = taskStats(task([ranFor('plan', [0, 4]), ranFor('plan', [4, 10])]), ['plan']);

    expect(stats.total.usage).toEqual({});
    expect(stats.total.usage.costUsd).toBeUndefined();
    expect(stats.total.wallMs).toBe(10 * MINUTE);
  });

  it('groups runs by stage in workflow order, counts in-progress runs but not their time', () => {
    const inProgress = EngineFixtures.run({ stage: 'build', runId: 'live', startedAt: at(30) });
    const runs = [ranFor('build', [10, 20]), ranFor('plan', [0, 10]), ranFor('x', [20, 25]), inProgress];

    const stats = taskStats(task(runs), ['plan', 'build']);

    expect(stats.stages.map(stage => stage.stage)).toEqual(['plan', 'build', 'x']);
    expect(stats.stages[1]).toMatchObject({ stage: 'build', runs: 2, wallMs: 10 * MINUTE });
    expect(stats.total).toMatchObject({ runs: 4, wallMs: 25 * MINUTE });
  });

  it('sums usage per stage and for the task, and takes loops from task.loops', () => {
    const runs = [
      ranFor('build', [0, 1], { inputTokens: 10, outputTokens: 2, costUsd: 0.5 }),
      ranFor('build', [1, 2], { inputTokens: 5, cacheReadTokens: 100 }),
      ranFor('review', [2, 3], { inputTokens: 1, costUsd: 0.25 }),
    ];

    const stats = taskStats(task(runs, { loops: { build: 2, review: 1 } }), ['build', 'review']);

    expect(stats.stages[0]).toMatchObject({
      loops: 2,
      usage: { inputTokens: 15, outputTokens: 2, cacheReadTokens: 100, costUsd: 0.5 },
    });

    expect(stats.stages[1]).toMatchObject({ loops: 1, usage: { inputTokens: 1, costUsd: 0.25 } });

    expect(stats.total).toMatchObject({
      loops: 3,
      usage: { inputTokens: 16, outputTokens: 2, cacheReadTokens: 100, costUsd: 0.75 },
    });

    expect(stats).toMatchObject({ taskId: 'T-001', title: 'Add login', status: 'running' });
  });
});

describe('taskStats models', () => {
  it('lists the distinct models of each stage in first-run order, and none for a command', () => {
    const runs = [
      ranFor('build', [0, 1], { model: 'opus' }),
      ranFor('build', [1, 2], { model: 'sonnet', effort: 'low' }),
      ranFor('build', [2, 3], { model: 'opus' }),
      ranFor('merge', [3, 4], { kind: 'command' }),
    ];

    const stats = taskStats(task(runs), ['build', 'merge']);

    expect(stats.stages.map(({ stage, models }) => [stage, models])).toEqual([
      ['build', ['opus', 'sonnet (low)']],
      ['merge', []],
    ]);
  });
});

describe('statsRows', () => {
  function tasted(persona: string, span: readonly [number, number], extra: Partial<RunRecord>): RunRecord {
    return ranFor('taste', span, { runId: `${persona}-${span[0]}`, persona, ...extra });
  }

  it('splits a stage by persona when its runs name several', () => {
    const tasting = task(
      [
        ranFor('cook', [0, 2], { persona: 'chef', costUsd: 1 }),
        ranFor('taste', [2, 3], { kind: 'setup' }),
        tasted('salt', [3, 7], { round: 1, model: 'opus', inputTokens: 10, costUsd: 0.5 }),
        tasted('heat', [3, 5], { round: 1, model: 'sonnet', inputTokens: 20, costUsd: 0.25 }),
        tasted('sour', [3, 4], { round: 1 }),
        tasted('salt', [8, 9], { round: 2, model: 'sonnet', inputTokens: 1, costUsd: 0.125 }),
        tasted('heat', [8, 11], { round: 2, model: 'sonnet' }),
        ranFor('serve', [11, 11], { kind: 'skipped' }),
      ],
      { loops: { taste: 1 } }
    );

    const rows = statsRows(tasting, ['cook', 'taste', 'serve']);

    expect(rows).toEqual([
      { stage: 'cook', models: ['default'], wallMs: 2 * MINUTE, runs: 1, loops: 0, usage: { costUsd: 1 } },
      { stage: 'taste', models: [], wallMs: MINUTE, runs: 1, loops: 1, usage: {} },
      {
        stage: 'taste',
        persona: 'salt',
        models: ['opus', 'sonnet'],
        wallMs: 5 * MINUTE,
        runs: 2,
        loops: 1,
        usage: { inputTokens: 11, costUsd: 0.625 },
      },
      {
        stage: 'taste',
        persona: 'heat',
        models: ['sonnet'],
        wallMs: 5 * MINUTE,
        runs: 2,
        loops: 1,
        usage: { inputTokens: 20, costUsd: 0.25 },
      },
      { stage: 'taste', persona: 'sour', models: ['default'], wallMs: MINUTE, runs: 1, loops: 1, usage: {} },
    ]);

    const { total } = taskStats(tasting, []);
    const sum = (pick: (row: (typeof rows)[number]) => number) => rows.reduce((all, row) => all + pick(row), 0);
    expect(sum(row => row.wallMs)).toBe(total.wallMs);
    expect(sum(row => row.runs)).toBe(total.runs);
    expect(sum(row => row.usage.inputTokens ?? 0)).toBe(total.usage.inputTokens);
    expect(sum(row => row.usage.costUsd ?? 0)).toBe(total.usage.costUsd);
  });

  it('keeps one row without a persona for a stage that one persona ran', () => {
    const rows = statsRows(task([tasted('salt', [0, 1], {}), tasted('salt', [1, 2], {})]), ['taste']);

    expect(rows).toHaveLength(1);
    expect(rows[0]).not.toHaveProperty('persona');
  });
});

describe('timeToMergeMs', () => {
  it('measures from createdAt to the end of the last successful merge run', () => {
    const runs = [ranFor('merge', [5, 10], { exitCode: 1 }), ranFor('merge', [15, 20])];

    expect(timeToMergeMs(task(runs))).toBe(20 * MINUTE);
  });

  it('is undefined without a finished successful merge run', () => {
    const live = EngineFixtures.run({ stage: 'merge', startedAt: at(5), exitCode: 0 });

    expect(timeToMergeMs(task([live, ranFor('merge', [1, 2], { exitCode: 1 })]))).toBeUndefined();
    expect(timeToMergeMs(task([ranFor('merge', [1, 2])], { createdAt: 'garbage' }))).toBeUndefined();
  });
});

describe('factoryStats', () => {
  it('computes median time to merge from the last successful merge run and stage shares', () => {
    const slow = task([ranFor('plan', [0, 30]), ranFor('merge', [50, 60])], { id: 'T-001' });

    const fast = task([ranFor('plan', [0, 5]), ranFor('merge', [8, 10], { exitCode: 1 }), ranFor('merge', [15, 20])], {
      id: 'T-002',
    });

    const live = EngineFixtures.run({ stage: 'merge', startedAt: at(5), exitCode: 0 });
    const unmerged = task([ranFor('build', [0, 3]), live], { id: 'T-003' });

    const stats = factoryStats([slow, fast, unmerged], ['plan', 'build', 'merge']);

    expect(stats.tasks.map(stats => stats.taskId)).toEqual(['T-001', 'T-002', 'T-003']);
    expect(stats.summary).toMatchObject({ taskCount: 3, mergedTaskCount: 2, medianTimeToMergeMs: 40 * MINUTE });
    expect(stats.summary.totalWallMs).toBe((30 + 10 + 5 + 2 + 5 + 3) * MINUTE);
    expect(stats.summary.stageShares.map(share => share.stage)).toEqual(['plan', 'build', 'merge']);
    const shareSum = stats.summary.stageShares.reduce((sum, share) => sum + share.share, 0);
    expect(shareSum).toBeCloseTo(1, 9);

    for (const share of stats.summary.stageShares) {
      expect(share.share).toBeCloseTo(share.wallMs / stats.summary.totalWallMs, 12);
    }
  });

  it('counts done and cancelled tasks separately', () => {
    const tasks = [
      task([], { id: 'T-001', status: 'done' }),
      task([], { id: 'T-002', status: 'cancelled' }),
      task([], { id: 'T-003', status: 'cancelled' }),
      task([], { id: 'T-004', status: 'running' }),
    ];

    expect(factoryStats(tasks, ['plan']).summary).toMatchObject({
      taskCount: 4,
      doneTaskCount: 1,
      cancelledTaskCount: 2,
    });
  });

  it('summarises no tasks without a median and with no shares', () => {
    expect(factoryStats([], ['plan'])).toEqual({
      tasks: [],
      summary: {
        taskCount: 0,
        doneTaskCount: 0,
        cancelledTaskCount: 0,
        mergedTaskCount: 0,
        totalWallMs: 0,
        stageShares: [],
      },
    });
  });

  it('gives a 0 share when total wall time is 0', () => {
    const stats = factoryStats([task([ranFor('plan', [0, 0])])], ['plan']);

    expect(stats.summary.stageShares).toEqual([{ stage: 'plan', wallMs: 0, share: 0 }]);
  });
});

describe('median', () => {
  it('handles odd, even and empty inputs', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeUndefined();
  });
});

describe('costLabel', () => {
  it.each([
    { costUsd: 16.234, label: '$16.23' },
    { costUsd: 0, label: '$0.00' },
    { costUsd: undefined, label: '-' },
  ])('shows $costUsd as $label', ({ costUsd, label }) => {
    expect(costLabel(costUsd)).toBe(label);
  });
});

describe('tokensLabel', () => {
  it.each([
    {
      usage: { inputTokens: 1_234_567, outputTokens: 12_345, cacheReadTokens: 950 },
      label: '1.2M in, 12.3K out, 950 cache read',
    },
    { usage: { inputTokens: 0 }, label: '0 in, - out, - cache read' },
  ])('shows $label', ({ usage, label }) => {
    expect(tokensLabel(usage)).toBe(label);
  });
});
