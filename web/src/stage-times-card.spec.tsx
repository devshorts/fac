import { render, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { RunRecord } from '../../src/tasks/task-state.js';

import { taskView, type TaskViewOptions } from '../../src/testing/fake-factory-app.js';
import { RunTimes } from '../../src/testing/run-times.js';
import { TastingWorkflow } from '../../src/testing/tasting-workflow.js';
import { buildStageTimeline } from '../../src/views/stage-timeline.js';
import { StageTimesCard } from './stage-times-card.js';

const { run } = RunTimes;

function tasted(persona: string, [from, to]: readonly [number, number], record: Partial<RunRecord> = {}): RunRecord {
  return run({ stage: 'taste', persona, round: 1, verdict: 'pass', from, to, ...record });
}

/** The card of a task in the cook, taste, plate, serve workflow. */
class TimesCard {
  private constructor(readonly root: HTMLElement) {}

  static render(task: TaskViewOptions, now: number): TimesCard {
    const timeline = buildStageTimeline({
      view: taskView('T-001', task),
      config: new TastingWorkflow().config(),
      events: [],
      now: RunTimes.at(now),
    });

    return new TimesCard(render(<StageTimesCard timeline={timeline} tone="cyan" />).container);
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

    expect(card.cells('salt')).toEqual(['salt', '10s', '', 'passed']);
    expect(card.cells('heat')).toEqual(['heat', '20s', '', 'running']);
    expect(card.cells('sour')).toEqual(['sour', '-', '', 'waiting']);
    expect(card.fills('heat')).toEqual(['fill-cyan']);
    expect(card.row('salt').querySelector('.agent-state-passed')).not.toBeNull();
    expect(card.row('heat').querySelector('.agent-state-running')).not.toBeNull();

    const current = card.rows().filter(row => row.getAttribute('aria-current') === 'step');
    expect(current).toEqual([card.row('taste')]);
    expect(card.row('taste').firstElementChild?.className).toBe('stage-name stage-current text-cyan');
    expect(card.row('cook').firstElementChild?.className).toBe('stage-name stage-done');
    expect(card.row('plate').firstElementChild?.className).toBe('stage-name stage-future');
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
      ['cook', '-', '-', ''],
      ['taste', '-', '-', ''],
      ['plate', '-', '-', ''],
      ['serve', '-', '-', ''],
    ]);

    expect(card.root.querySelectorAll('.stage-bar, .stage-legend')).toHaveLength(0);
    expect(card.root.textContent).toContain('0s working, 0s waiting, cost -');
  });
});
