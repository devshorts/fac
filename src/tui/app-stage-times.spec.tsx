import { describe, expect, it, onTestFinished } from 'vitest';

import type { StageTimeline } from '../views/stage-timeline.js';
import type { StageTimelineDrawing, StageTimelineView } from './task-view/stage-timeline-view.js';

import { formatTaskStats } from '../cli/stats-command.js';
import { type FactoryConfig, WorkflowSchema } from '../config/schema.js';
import { type TaskState, TERMINAL_STATUSES } from '../tasks/task-state.js';
import { taskView, type TaskViewOptions, tuiTestConfig } from '../testing/fake-factory-app.js';
import { RunTimes } from '../testing/run-times.js';
import { SettableClockEnv } from '../testing/settable-clock-env.js';
import { TastingWorkflow } from '../testing/tasting-workflow.js';
import { KEYS, TuiHarness, type TuiHarnessOptions } from '../testing/tui-harness.js';
import { taskStats } from '../views/task-stats.js';
import { plainLine } from './text/styled-text.js';

const SHOW_FINISHED = 'A';

/** The Overview of one task of the tasting workflow, with a clock the test moves; closed when the test ends. */
class StageTimesScreen {
  private constructor(
    readonly h: TuiHarness,
    private readonly clock: SettableClockEnv
  ) {}

  static async open(
    task: TaskViewOptions,
    options: {
      readonly at: number;
      readonly config?: FactoryConfig;
      readonly size?: TuiHarnessOptions['size'];
      readonly view?: StageTimelineView;
    }
  ): Promise<StageTimesScreen> {
    const clock = new SettableClockEnv(RunTimes.at(options.at));

    const h = TuiHarness.create([taskView('T-001', task)], {
      config: options.config ?? new TastingWorkflow().config(),
      size: options.size ?? { columns: 120, rows: 40 },
      appProps: { env: clock, pollMs: 10, stageTimelineView: options.view },
    });

    onTestFinished(() => {
      h.dispose();
    });

    await h.start();
    await h.press(...(TERMINAL_STATUSES.has(task.status) ? [SHOW_FINISHED] : []), KEYS.enter);

    return new StageTimesScreen(h, clock);
  }

  /** Filled cells in the row of `stage`. */
  barColumns(stage: string): number {
    const below = this.h.cellOf('│ Stage times').y + 1;
    const y = below + this.body().findIndex(row => row.trim().startsWith(`${stage} `));
    const frame = this.h.styledFrame();
    const cells = Array.from(this.h.frame().split('\n')[y] ?? '');

    return cells.filter((_, x) => frame.styleAt(y, x).bg !== undefined).length;
  }

  /** The rows of the card under its heading, without its borders. */
  body(): string[] {
    const rows = this.h.frame().split('\n');
    const top = this.h.cellOf('│ Stage times').y + 1;
    const bottom = rows.findIndex((row, index) => index > top && row.startsWith('╰'));

    return rows.slice(top, bottom).map(row => (/^│ (.*?) *│/.exec(row)?.[1] ?? '').trimEnd());
  }

  heading(): string {
    return /│ Stage times {2}(.*?) *│/.exec(this.h.frame())?.[1] ?? '';
  }

  /** Moves the clock and waits for the frame a poll draws at that time. */
  async moveTo(seconds: number): Promise<void> {
    this.clock.setNow(RunTimes.at(seconds));
    await this.h.waitForReload();
  }

  /** The row of `stage`, with each run of spaces as one. */
  row(stage: string): string | undefined {
    return this.body()
      .map(row => row.replaceAll(/ +/g, ' ').trim())
      .find(row => row.replace('> ', '').startsWith(`${stage} `));
  }
}

const COOKED = RunTimes.run({ stage: 'cook', persona: 'chef', from: 0, to: 60 });

/** What `fac stats <id>` prints in the COST column, by the STAGE column. */
function statsCosts(task: TaskState, config: FactoryConfig): Partial<Record<string, string>> {
  const stageOrder = config.workflow.stages.map(({ name }) => name);
  const rows = formatTaskStats(taskStats(task, stageOrder)).split('\n').slice(2);
  const cells = rows.map(row => row.trim().split(/ {2,}/));
  const costColumn = cells[0]?.indexOf('COST') ?? -1;

  return Object.fromEntries(cells.slice(1).map(row => [row[0] ?? '', row[costColumn] ?? '']));
}

describe('Stage times', () => {
  it('grows while a run is in progress', async () => {
    const runs = [COOKED, RunTimes.run({ stage: 'plate', from: 90 })];
    const screen = await StageTimesScreen.open({ status: 'running', stage: 'plate', runs }, { at: 100 });
    expect([screen.row('plate'), screen.heading()]).toEqual(['> plate 10s -+', '1m10s working, 30s waiting, cost -']);

    await screen.moveTo(160);

    expect([screen.row('plate'), screen.heading()]).toEqual(['> plate 1m10s -+', '2m10s working, 30s waiting, cost -']);
  });

  it.each([
    {
      status: 'awaiting_gate',
      before: '1m00s working, 40s waiting, cost -',
      after: '1m00s working, 1m40s waiting, cost -',
    },
    { status: 'done', before: '1m00s working, 20s waiting, cost -', after: '1m00s working, 20s waiting, cost -' },
    { status: 'cancelled', before: '1m00s working, 20s waiting, cost -', after: '1m00s working, 20s waiting, cost -' },
  ] as const)('shows working and waiting apart in the heading of a task that is $status', async expected => {
    const { status, before, after } = expected;
    const task = { status, stage: 'serve', runs: [COOKED], updatedAt: RunTimes.iso(80) };
    const screen = await StageTimesScreen.open(task, { at: 100 });
    expect(screen.heading()).toBe(before);

    await screen.moveTo(160);

    expect(screen.heading()).toBe(after);
  });

  it('works on another workflow, with a row per persona of the current stage', async () => {
    const runs = [
      COOKED,
      RunTimes.run({ stage: 'taste', persona: 'salt', round: 1, from: 60, to: 90, verdict: 'pass' }),
      RunTimes.run({ stage: 'taste', persona: 'heat', round: 1, from: 90 }),
    ];

    const screen = await StageTimesScreen.open({ status: 'running', stage: 'taste', runs }, { at: 100 });

    expect(
      screen
        .body()
        .slice(0, 8)
        .map(row => row.replace(/^> /, '').trim().split(/ +/).join(' '))
    ).toEqual([
      'cook 1m00s -',
      'taste 40s -+',
      '2 runs, - in, - out, - cache read',
      'salt 30s passed',
      'heat 10s running',
      'sour - waiting',
      'plate - -',
      'serve - -',
    ]);
  });

  it.each([
    { columns: 80, rows: 24 },
    { columns: 100, rows: 24 },
    { columns: 120, rows: 40 },
  ])('shows the costs of fac stats within the card at $columns x $rows', async size => {
    const config = new TastingWorkflow().config();
    const usage = { inputTokens: 123_456_789, outputTokens: 234_567, cacheReadTokens: 345_678_901 };

    const runs = [
      RunTimes.run({ stage: 'cook', persona: 'chef', from: 0, to: 60, costUsd: 1.234, ...usage }),
      RunTimes.run({ stage: 'plate', from: 60, to: 90 }),
      RunTimes.run({ stage: 'cook', persona: 'chef', from: 90, to: 5000, costUsd: 10, ...usage }),
      RunTimes.run({ stage: 'serve', persona: 'waiter', from: 5000, to: 5600, costUsd: 0.5, ...usage }),
      RunTimes.run({ stage: 'serve', persona: 'waiter', from: 5600 }),
    ];

    const task = { status: 'running', stage: 'serve', runs } as const;
    const costs = statsCosts(taskView('T-001', task).task, config);
    const screen = await StageTimesScreen.open(task, { at: 5700, config, size });

    expect(costs).toEqual({ cook: '$11.23', plate: '-', serve: '$0.50', TOTAL: '$11.73' });
    expect(screen.row('cook')).toBe(`cook 1h22m ${costs.cook} 2 runs`);
    expect(screen.row('plate')).toBe(`plate 30s ${costs.plate} sent back once`);
    expect(screen.row('serve')).toBe(`> serve 11m40s ${costs.serve}+`);
    expect(screen.row('taste')).toBe('taste - -');
    expect(screen.body().map(row => row.trim())).toContain('2 runs, 123.5M in, 234.6K out, 345.7M cache read');
    expect(screen.heading()).toBe(`1h35m working, 0s waiting, cost ${costs.TOTAL}`);
    expect(screen.barColumns('cook')).toBeGreaterThanOrEqual(20);

    expect(
      screen.h
        .frame()
        .split('\n')
        .filter(row => row.length > size.columns)
    ).toEqual([]);
  });

  it('keeps the current stage in view until the card scrolls', async () => {
    const stages = Array.from({ length: 13 }, (_, index) => ({
      name: `step-${String(index + 1).padStart(2, '0')}`,
      description: 'Step',
      run: 'true',
    }));

    const config = { ...tuiTestConfig(), workflow: WorkflowSchema.parse({ stages }) };

    const screen = await StageTimesScreen.open(
      { status: 'running', stage: 'step-11' },
      { at: 0, config, size: { columns: 80, rows: 24 } }
    );

    expect(screen.body()).toHaveLength(8);
    expect(screen.body()[0]).toContain('step-04');
    expect(screen.body().at(-1)).toContain('> step-11');

    await screen.h.press(KEYS.down, KEYS.up);

    expect(screen.body()[0]).toContain('step-03');
    expect(screen.body().at(-1)).toContain('step-10');
  });

  it('draws the timeline through another view', async () => {
    const view: StageTimelineView = {
      draw: ({ stages }: StageTimeline): StageTimelineDrawing => ({
        lines: stages.map(({ stage, wallMs }) => plainLine(`${stage}=${wallMs ?? 'none'}`)),
        currentRows: undefined,
      }),
    };

    const screen = await StageTimesScreen.open(
      { status: 'awaiting_gate', stage: 'taste', runs: [COOKED] },
      { at: 100, view }
    );

    expect(screen.body().slice(0, 5)).toEqual(['cook=60000', 'taste=none', 'plate=none', 'serve=none', '']);
    expect(screen.heading()).toBe('1m00s working, 40s waiting, cost -');
  });
});
