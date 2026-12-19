import { afterEach, describe, expect, it } from 'vitest';

import type { RunRecord, TaskState } from '../../../tasks/task-state.js';
import type { FactoryStats, TaskStats } from '../../../views/task-stats.js';

import { FactoryError } from '../../../engine/errors.js';
import { CapturingCliContext } from '../../../testing/capturing-cli-context.js';
import { DriverHarness } from '../../../testing/driver-harness.js';
import { EngineFixtures } from '../../../testing/engine-fixtures.js';
import { TastingWorkflow } from '../../../testing/tasting-workflow.js';
import { formatDuration } from '../../../views/duration-label.js';
import { buildProgram } from '../../program.js';

const CREATED = '2026-02-01T10:00:00.000Z';
const MINUTE = 60_000;

const harnesses: DriverHarness[] = [];

afterEach(async () => {
  await Promise.all(harnesses.splice(0).map(created => created.dispose()));
});

function harness(): DriverHarness {
  const created = DriverHarness.create({
    workflow: {
      stages: [
        { name: 'plan', description: 'Plan', persona: 'planner' },
        { name: 'build', description: 'Build', persona: 'planner' },
        { name: 'review', description: 'Review', persona: 'planner' },
        { name: 'merge', description: 'Merge', run: 'true' },
      ],
    },
    personas: [{ name: 'planner', description: 'Plans', prompt: 'You plan.' }],
  });

  harnesses.push(created);

  return created;
}

function at(minutes: number): string {
  return new Date(Date.parse(CREATED) + minutes * MINUTE).toISOString();
}

function ranFor(
  stage: string,
  [from, to]: readonly [from: number, to: number],
  extra: Partial<RunRecord> = {}
): RunRecord {
  return EngineFixtures.run({ stage, runId: `${stage}-${from}`, startedAt: at(from), endedAt: at(to), ...extra });
}

function seed(h: DriverHarness, overrides: Partial<TaskState>): TaskState {
  const task = EngineFixtures.task({ id: h.store.allocateId(), createdAt: CREATED, ...overrides });
  h.store.init(task);

  return task;
}

function seedMergedTask(h: DriverHarness): TaskState {
  return seed(h, {
    title: 'Add login',
    status: 'done',
    loops: { build: 1 },
    runs: [
      ranFor('plan', [0, 4]),
      ranFor('build', [4, 10], {
        model: 'opus',
        inputTokens: 1200,
        outputTokens: 34_000,
        cacheReadTokens: 1_218_556,
        cacheCreationTokens: 69_363,
        costUsd: 1.0759672,
      }),
      ranFor('build', [12, 15], {
        model: 'sonnet',
        effort: 'low',
        inputTokens: 22,
        outputTokens: 7602,
        costUsd: 0.4609,
      }),
      ranFor('merge', [15, 16], { kind: 'command' }),
    ],
  });
}

async function run(h: DriverHarness, args: string[]): Promise<CapturingCliContext> {
  const context = new CapturingCliContext(h.app);
  await buildProgram(context).parseAsync(args, { from: 'user' });

  return context;
}

function rowFor(tableRows: readonly string[][], label: string): string[] {
  const row = tableRows.find(cells => cells[0] === label);
  if (row === undefined) {
    throw new Error(`no row ${label} in:\n${tableRows.map(cells => cells.join('  ')).join('\n')}`);
  }

  return row;
}

describe('fac stats <id>', () => {
  it('prints one row per stage with runs and a total row for a task', async () => {
    const h = harness();
    const task = seedMergedTask(h);

    const { output, tableRows } = await run(h, ['stats', task.id]);

    const lines = output.split('\n');
    expect(lines[0]).toBe(`${task.id}  Add login  (done)`);
    expect(lines[1]).toBe('');

    expect(tableRows[2]).toEqual([
      'STAGE',
      'WALL',
      'INPUT',
      'OUTPUT',
      'CACHE READ',
      'CACHE WRITE',
      'COST',
      'RUNS',
      'LOOPS',
      'MODELS',
    ]);

    expect(tableRows.slice(3).map(cells => cells[0])).toEqual(['plan', 'build', 'merge', 'TOTAL']);

    expect(rowFor(tableRows, 'build')).toEqual([
      'build',
      formatDuration(9 * MINUTE),
      '1,222',
      '41,602',
      '1,218,556',
      '69,363',
      '$1.54',
      '2',
      '1',
      'opus, sonnet (low)',
    ]);

    expect(rowFor(tableRows, 'merge')).toEqual(['merge', '1m00s', '-', '-', '-', '-', '-', '1', '0', '-']);

    expect(rowFor(tableRows, 'TOTAL')).toEqual([
      'TOTAL',
      '14m00s',
      '1,222',
      '41,602',
      '1,218,556',
      '69,363',
      '$1.54',
      '4',
      '1',
      '-',
    ]);
  });

  it('prints a row per persona of a stage that runs several', async () => {
    const h = TastingWorkflow.harness();
    const task = await TastingWorkflow.failedTask(h);

    const { tableRows } = await run(h, ['stats', task.id]);

    const runsColumn = tableRows.slice(3).map(cells => [cells[0], cells[7]]);

    expect(runsColumn).toEqual([
      ['cook', '1'],
      ['taste (salt)', '1'],
      ['taste (heat)', '1'],
      ['taste (sour)', '1'],
      ['TOTAL', '4'],
    ]);
  });

  it('keeps one entry per stage in --json when a stage runs several personas', async () => {
    const h = TastingWorkflow.harness();
    const task = await TastingWorkflow.failedTask(h);

    const { output } = await run(h, ['stats', task.id, '--json']);

    const { stages } = JSON.parse(output) as TaskStats;

    expect(stages.map(({ stage, runs }) => [stage, runs])).toEqual([
      ['cook', 1],
      ['taste', 3],
    ]);

    expect(stages[1]).not.toHaveProperty('persona');
  });

  it('prints - for cost a task never reported', async () => {
    const h = harness();
    const task = seed(h, { runs: [ranFor('plan', [0, 4])] });

    const text = await run(h, ['stats', task.id]);
    const json = await run(h, ['stats', task.id, '--json']);

    expect(rowFor(text.tableRows, 'TOTAL')[6]).toBe('-');
    const stats = JSON.parse(json.output) as TaskStats;
    expect(stats.total.usage).not.toHaveProperty('costUsd');
  });

  it('prints the heading and no table for a task with no runs', async () => {
    const h = harness();
    const task = seed(h, { title: 'Empty', status: 'ready' });

    const { output } = await run(h, ['stats', task.id]);

    expect(output).toBe(`${task.id}  Empty  (ready)\n\nNo runs yet.`);
  });

  it('rejects an unknown task like fac logs', async () => {
    const h = harness();

    const stats = run(h, ['stats', 'T-999']);
    const logs = run(h, ['logs', 'T-999']);

    await expect(stats).rejects.toThrow(FactoryError);
    await expect(stats).rejects.toThrow('No task T-999');
    await expect(logs).rejects.toThrow('No task T-999');
  });
});

describe('fac stats', () => {
  it('prints every task and the factory summary', async () => {
    const h = harness();
    const merged = seedMergedTask(h);
    const open = seed(h, { title: 'Add logout', runs: [ranFor('plan', [0, 2])] });

    const { output, tableRows } = await run(h, ['stats']);

    expect(tableRows[0]).toEqual([
      'ID',
      'STATUS',
      'WALL',
      'INPUT',
      'OUTPUT',
      'CACHE READ',
      'CACHE WRITE',
      'COST',
      'RUNS',
      'LOOPS',
      'TO MERGE',
      'TITLE',
    ]);

    expect(rowFor(tableRows, merged.id)).toEqual([
      merged.id,
      'done',
      '14m00s',
      '1,222',
      '41,602',
      '1,218,556',
      '69,363',
      '$1.54',
      '4',
      '1',
      '16m00s',
      'Add login',
    ]);

    expect(rowFor(tableRows, open.id)).toEqual([
      open.id,
      'running',
      '2m00s',
      '-',
      '-',
      '-',
      '-',
      '-',
      '1',
      '0',
      '-',
      'Add logout',
    ]);

    expect(output).toContain('\n\nTasks: 2 (1 done, 0 cancelled, 1 merged)\nMedian time to merge: 16m00s\n\n');
    expect(rowFor(tableRows, 'STAGE')).toEqual(['STAGE', 'WALL', 'SHARE']);
    expect(rowFor(tableRows, 'plan')).toEqual(['plan', '6m00s', '37.5%']);
    expect(rowFor(tableRows, 'build')).toEqual(['build', '9m00s', '56.3%']);
    expect(rowFor(tableRows, 'merge')).toEqual(['merge', '1m00s', '6.3%']);
  });

  it('prints the same numbers as JSON', async () => {
    const h = harness();
    const merged = seedMergedTask(h);
    seed(h, { title: 'Add logout', runs: [ranFor('plan', [0, 2])] });

    const factoryText = await run(h, ['stats']);
    const factory = JSON.parse((await run(h, ['stats', '--json'])).output) as FactoryStats;
    const taskText = await run(h, ['stats', merged.id]);
    const task = JSON.parse((await run(h, ['stats', merged.id, '--json'])).output) as TaskStats;

    expect(Array.isArray(factory.tasks)).toBe(true);
    expect(factory.tasks).toHaveLength(2);
    expect(typeof factory.summary).toBe('object');
    expect(formatDuration(factory.tasks[0]?.total.wallMs ?? -1)).toBe(rowFor(factoryText.tableRows, merged.id)[2]);

    expect(factoryText.output).toContain(
      `Median time to merge: ${formatDuration(factory.summary.medianTimeToMergeMs ?? -1)}`
    );

    expect(task.stages.map(stage => stage.stage)).toEqual(['plan', 'build', 'merge']);

    expect(task.stages.map(stage => rowFor(taskText.tableRows, stage.stage)[1])).toEqual(
      task.stages.map(stage => formatDuration(stage.wallMs))
    );
  });

  it('prints the empty-factory message, or an empty summary as JSON', async () => {
    const h = harness();

    const text = await run(h, ['stats']);
    const json = await run(h, ['stats', '--json']);

    expect(text.output).toBe('No tasks yet. Create one with `fac new <title>`.');

    expect(JSON.parse(json.output)).toEqual({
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

  it('counts cancelled tasks apart from done ones', async () => {
    const h = harness();
    seedMergedTask(h);
    seed(h, { title: 'Add logout', status: 'cancelled' });

    const { output } = await run(h, ['stats']);

    expect(output).toContain('Tasks: 2 (1 done, 1 cancelled, 1 merged)');
  });

  it('prints - for the median when no task merged', async () => {
    const h = harness();
    seed(h, { runs: [ranFor('plan', [0, 2])] });

    const { output } = await run(h, ['stats']);

    expect(output).toContain('Tasks: 1 (0 done, 0 cancelled, 0 merged)\nMedian time to merge: -');
  });
});
