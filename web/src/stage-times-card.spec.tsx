import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { format } from 'date-fns';
import { describe, expect, it, vi } from 'vitest';

import type { InboxEvent, RunRecord } from '../../src/tasks/task-state.js';
import type { CommandFailure } from '../../src/views/run-explanations.js';

import { taskView, type TaskViewOptions } from '../../src/testing/fake-factory-app.js';
import { RunTimes } from '../../src/testing/run-times.js';
import { TastingWorkflow } from '../../src/testing/tasting-workflow.js';
import { explainRuns } from '../../src/views/run-explanations.js';
import { buildStageTimeline } from '../../src/views/stage-timeline.js';
import { StageTimesCard } from './stage-times-card.js';

const { run } = RunTimes;

function tasted(persona: string, [from, to]: readonly [number, number], record: Partial<RunRecord> = {}): RunRecord {
  return run({ stage: 'taste', persona, round: 1, verdict: 'pass', from, to, ...record });
}

interface Scene extends TaskViewOptions {
  readonly events?: readonly InboxEvent[];
  /** What the log of every failed command says. */
  readonly failure?: CommandFailure;
}

/** The card of a task in the cook, taste, plate, serve workflow. */
class TimesCard {
  private constructor(readonly root: HTMLElement) {}

  static render({ events = [], failure = {}, ...task }: Scene, now: number): TimesCard {
    const view = taskView('T-001', task);
    const input = { view, config: new TastingWorkflow().config(), events, now: RunTimes.at(now) };

    const logs = { commandFailure: () => failure, feedback: () => undefined, blockedReason: () => undefined };

    const card = (
      <StageTimesCard
        timeline={buildStageTimeline(input)}
        runs={view.task.runs}
        explanations={explainRuns({ ...input, logs })}
        tone="cyan"
      />
    );

    return new TimesCard(render(card).container);
  }

  bar(name: string): HTMLElement | null {
    return this.row(name).querySelector<HTMLElement>('.stage-bar');
  }

  /** The text of each cell in the row of a stage or agent. */
  cells(name: string): (string | null)[] {
    return within(this.row(name))
      .getAllByRole('cell')
      .map(cell => cell.textContent);
  }

  fills(name: string): string[] {
    return [...(this.bar(name)?.children ?? [])].map(segment => segment.className);
  }

  row(name: string): HTMLElement {
    const found = this.rows().find(row => row.firstElementChild?.textContent === name);
    if (found === undefined) {
      throw new Error(`no row ${name}`);
    }

    return found;
  }

  rows(): HTMLElement[] {
    return within(this.table()).getAllByRole('row');
  }

  table(): HTMLElement {
    return within(this.root).getByRole('table', { name: 'Stage times' });
  }

  /** Points at the button and reads the lines of the tooltip it opens. */
  async tooltipOf(name: string): Promise<(string | null)[]> {
    await userEvent.hover(within(this.root).getByRole('button', { name }));
    const tooltip = await screen.findByRole('tooltip');

    return [...tooltip.children].map(line => line.textContent);
  }
}

/** cook, a taste that fails, cook again, and a second taste in progress. */
const SENT_BACK: TaskViewOptions = {
  status: 'running',
  stage: 'taste',
  runs: [
    run({ stage: 'cook', persona: 'chef', from: 0, to: 60 }),
    tasted('salt', [60, 70]),
    tasted('heat', [70, 90], { verdict: 'fail' }),
    run({ stage: 'cook', persona: 'chef', from: 90, to: 150 }),
    run({ stage: 'taste', persona: 'salt', round: 2, from: 150 }),
  ],
};

describe('StageTimesCard bars', () => {
  it('draws one segment per run', () => {
    const card = TimesCard.render(SENT_BACK, 180);

    expect(card.fills('cook')).toEqual(['fill-greenDark', 'fill-yellow']);
    expect(card.fills('taste')).toEqual(['fill-greenDark', 'fill-green', 'fill-cyan']);
    expect(card.bar('plate')).toBeNull();
    expect(card.bar('cook')?.style.width).toBe('100%');
    expect(card.bar('taste')?.style.width).toBe('50%');

    const growth = [...(card.bar('taste')?.children ?? [])].map(segment => (segment as HTMLElement).style.flexGrow);
    expect(growth).toEqual(['10000', '20000', '30000']);
  });

  it('explains the colors', () => {
    const card = TimesCard.render(SENT_BACK, 180);

    expect(card.root.querySelector('.stage-legend')?.textContent).toBe('one shade per runafter a send-backrunning');
  });
});

describe('StageTimesCard rows', () => {
  it('says how often a stage ran and sent the task back', () => {
    const card = TimesCard.render(SENT_BACK, 180);

    expect(card.cells('cook').at(-1)).toBe('2 runs');
    expect(card.cells('taste').at(-1)).toBe('sent back once');
  });

  it('puts the working and waiting time and the cost in the heading', () => {
    const card = TimesCard.render(SENT_BACK, 180);

    expect(within(card.root).getByRole('heading').textContent).toBe('Stage times');
    expect(card.root.textContent).toContain('3m00s working, 0s waiting, cost -');
  });

  it('lists the agents of the current stage', () => {
    const card = TimesCard.render(
      {
        status: 'running',
        stage: 'taste',
        runs: [
          run({ stage: 'cook', persona: 'chef', from: 0, to: 60 }),
          tasted('salt', [60, 70], { inputTokens: 1200, outputTokens: 300, cacheReadTokens: 950 }),
          run({ stage: 'taste', persona: 'heat', round: 1, from: 70 }),
        ],
      },
      90
    );

    expect(card.rows().map(row => row.firstElementChild?.textContent)).toEqual([
      'Stage',
      'cook',
      'taste',
      '2 runs, 1.2K in, 300 out, 950 cache read',
      'salt',
      'heat',
      'sour',
      'plate',
      'serve',
    ]);

    expect(card.cells('salt')).toEqual(['salt', '10s', '', '', 'passed']);
    expect(card.cells('heat')).toEqual(['heat', '20s', '', '', 'running']);
    expect(card.cells('sour')).toEqual(['sour', '-', '', '', 'waiting']);
    expect(card.fills('heat')).toEqual(['fill-cyan']);
    expect(card.row('salt').querySelector('.agent-state-passed')).not.toBeNull();
    expect(card.row('heat').querySelector('.agent-state-running')).not.toBeNull();

    const current = card.rows().filter(row => row.getAttribute('aria-current') === 'step');
    expect(current).toEqual([card.row('taste')]);
    expect(card.row('taste').firstElementChild?.className).toBe('stage-name stage-current text-cyan');
    expect(card.row('cook').firstElementChild?.className).toBe('stage-name stage-done');
    expect(card.row('plate').firstElementChild?.className).toBe('stage-name stage-future');
  });

  it('lists a scope run of a persona apart from its root run', () => {
    const card = TimesCard.render(
      {
        status: 'running',
        stage: 'taste',
        runs: [
          run({ stage: 'cook', persona: 'chef', from: 0, to: 60 }),
          tasted('salt', [60, 70]),
          tasted('salt', [60, 80], { scope: 'a/b', verdict: 'fail' }),
        ],
      },
      90
    );

    expect(card.cells('salt')).toEqual(['salt', '10s', '', '', 'passed']);
    expect(card.cells('salt for a/b')).toEqual(['salt for a/b', '20s', '', '', 'failed']);
  });

  it('lists the agents of a done stage', () => {
    const card = TimesCard.render(
      {
        status: 'running',
        stage: 'plate',
        runs: [
          run({ stage: 'cook', persona: 'chef', from: 0, to: 60 }),
          tasted('salt', [60, 70]),
          tasted('heat', [70, 90], { verdict: 'fail' }),
        ],
      },
      100
    );

    expect(card.rows().map(row => row.firstElementChild?.textContent)).toEqual([
      'Stage',
      'cook',
      'taste',
      'salt',
      'heat',
      'sour',
      'plate',
      'serve',
    ]);

    expect(card.cells('heat')).toEqual(['heat', '20s', '', '', 'failed']);
    expect(card.cells('sour').at(-1)).toBe('waiting');
  });

  it('marks the cost of a stage still running', () => {
    const card = TimesCard.render(
      {
        status: 'running',
        stage: 'taste',
        runs: [
          run({ stage: 'cook', persona: 'chef', from: 0, to: 60 }),
          tasted('salt', [60, 70], { costUsd: 0.25 }),
          run({ stage: 'taste', persona: 'heat', round: 1, from: 70 }),
        ],
      },
      90
    );

    expect(card.cells('taste')[2]).toBe('$0.25+');
    expect(card.cells('cook')[2]).toBe('-');
  });

  it('shows - for every stage before the first run', () => {
    const card = TimesCard.render({ status: 'ready', stage: 'cook' }, 0);

    expect(['cook', 'taste', 'plate', 'serve'].map(name => card.cells(name))).toEqual([
      ['cook', '-', '-', '', ''],
      ['taste', '-', '-', '', ''],
      ['plate', '-', '-', '', ''],
      ['serve', '-', '-', '', ''],
    ]);

    expect(card.root.querySelectorAll('.stage-bar, .stage-legend')).toHaveLength(0);
    expect(card.root.textContent).toContain('0s working, 0s waiting, cost -');
  });
});

function clock(seconds: number): string {
  return format(RunTimes.at(seconds), 'HH:mm:ss');
}

function dayAndClock(seconds: number): string {
  return format(RunTimes.at(seconds), 'MMM d, HH:mm:ss');
}

describe('StageTimesCard tooltips', () => {
  it('tells what a run was, what it used and why it ran', async () => {
    const chef = {
      runner: 'claude',
      model: 'opus',
      effort: 'low',
      costUsd: 1.2,
      inputTokens: 1200,
      outputTokens: 300,
      note: 'Started a new session',
    } as const;

    const card = TimesCard.render(
      {
        status: 'running',
        stage: 'taste',
        runs: [
          run({ stage: 'cook', persona: 'chef', from: 0, to: 60 }),
          tasted('heat', [60, 70], { verdict: 'fail' }),
          run({ stage: 'cook', persona: 'chef', from: 70, to: 135, ...chef }),
        ],
      },
      180
    );

    expect(await card.tooltipOf('cook run 2, passed')).toEqual([
      'cook run 2, passed',
      `${dayAndClock(70)} to ${clock(135)}, 1m05s`,
      'chef, claude, opus, low effort',
      '$1.20, 1.2K in, 300 out',
      'Why it ran: sent back by taste: heat verdict FAIL',
      'Note: Started a new session',
    ]);
  });

  it('names the scope of a scope run', async () => {
    const card = TimesCard.render(
      {
        status: 'running',
        stage: 'taste',
        runs: [run({ stage: 'cook', persona: 'chef', scope: 'a/b', from: 0, to: 60 })],
      },
      90
    );

    expect(await card.tooltipOf('cook run 1, passed')).toContain('chef for a/b');
  });

  it('names the escalation step of a send-back', async () => {
    const card = TimesCard.render(
      {
        status: 'running',
        stage: 'taste',
        runs: [
          run({ stage: 'cook', persona: 'chef', from: 0, to: 60 }),
          tasted('heat', [60, 70], { verdict: 'fail' }),
          run({ stage: 'cook', persona: 'chef', from: 70, to: 135, escalatedAfter: 1 }),
        ],
      },
      180
    );

    const why = (await card.tooltipOf('cook run 2, passed')).find(line => line?.startsWith('Why it ran'));

    expect(why).toContain('escalation step for 1 failures');
  });

  it('leaves out what is not recorded', async () => {
    const card = TimesCard.render({ status: 'running', stage: 'plate', runs: [run({ stage: 'plate', from: 0 })] }, 30);

    expect(await card.tooltipOf('plate run 1, still running')).toEqual([
      'plate run 1, still running',
      `${dayAndClock(0)}, 30s so far`,
      'Why it ran: first run',
    ]);
  });

  it('names the conflicting files of a run and of the fix that followed', async () => {
    const scene: Scene = {
      status: 'running',
      stage: 'cook',
      runs: [
        run({ stage: 'cook', persona: 'chef', from: 0, to: 60 }),
        run({ stage: 'plate', from: 60, to: 70, exitCode: 1 }),
        run({ stage: 'cook', persona: 'chef', from: 70, to: 80 }),
      ],
      failure: { conflictFiles: ['a.ts', 'b.ts'] },
    };

    const card = TimesCard.render(scene, 90);

    expect((await card.tooltipOf('plate run 1, rebase conflict')).at(-1)).toBe(
      'Why it failed: conflicting files: a.ts, b.ts'
    );

    await userEvent.unhover(within(card.root).getByRole('button', { name: 'plate run 1, rebase conflict' }));

    expect((await card.tooltipOf('cook run 2, passed')).at(-1)).toBe(
      'Why it ran: conflict fix, sent back by plate: a.ts, b.ts'
    );
  });

  it('says why a stage without a bar was skipped', async () => {
    const skipped = run({
      stage: 'plate',
      kind: 'skipped',
      from: 60,
      to: 60,
      skipReason: 'size small is not in [large]',
    });

    const card = TimesCard.render({ status: 'running', stage: 'serve', runs: [skipped] }, 90);

    expect(card.bar('plate')).toBeNull();
    expect(await card.tooltipOf('-')).toEqual(['plate, skipped', `${dayAndClock(60)}: size small is not in [large]`]);
  });

  it('opens on keyboard focus, and Escape closes it alone', async () => {
    const onKeyDown = vi.fn();
    const card = TimesCard.render(SENT_BACK, 180);
    card.root.addEventListener('keydown', onKeyDown);

    await userEvent.tab();
    expect((await screen.findByRole('tooltip')).textContent).toContain('cook run 1, passed');

    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(onKeyDown).not.toHaveBeenCalled();

    await userEvent.tab();
    expect((await screen.findByRole('tooltip')).textContent).toContain('cook run 2, passed');
  });
});
