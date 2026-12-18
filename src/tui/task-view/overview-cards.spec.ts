import { describe, expect, it } from 'vitest';

import type { WorktreeChanges } from '../../git/git-service.js';
import type { RunRecord, StageFailure, TaskStatus } from '../../tasks/task-state.js';
import type { TaskFileLines } from '../../views/task-artifacts.js';
import type { WorktreeChangesRead } from '../dashboard/use-worktree-changes.js';

import { taskView } from '../../testing/fake-factory-app.js';
import { RunTimes } from '../../testing/run-times.js';
import { TastingWorkflow } from '../../testing/tasting-workflow.js';
import { buildStageTimeline } from '../../views/stage-timeline.js';
import { displayWidth } from '../text/display-width.js';
import { lineText, type StyledLine } from '../text/styled-text.js';
import { perCard } from './overview-card-specs.js';
import { compactCards, overviewTextCards } from './overview-cards.js';
import { buildTaskViewModel, type TaskViewModel, type TaskViewSources } from './task-view-model.js';

const WIDTH = 60;

interface CardSources {
  readonly status?: TaskStatus;
  readonly stage?: string;
  readonly runs?: RunRecord[];
  readonly lastFailure?: StageFailure;
  readonly files?: TaskFileLines[];
  readonly events?: TaskViewSources['events'];
  readonly changes?: WorktreeChangesRead;
  readonly width?: number;
  readonly now?: number;
}

/** A task of the tasting workflow: cook, taste (salt, heat, sour), plate (a command), serve. */
function modelOf(sources: CardSources): TaskViewModel {
  const { status = 'running', stage = 'cook', runs, lastFailure, files = [], events = [] } = sources;

  return buildTaskViewModel({
    view: taskView('T-001', { status, stage, runs, lastFailure }),
    config: new TastingWorkflow().config(),
    files,
    events,
    runChats: [],
    runLogLinks: [],
    boardLinks: [],
    taskDir: '/t',
  });
}

function cardsOf(sources: CardSources = {}) {
  const model = modelOf(sources);

  return overviewTextCards({
    model,
    timeline: buildStageTimeline({ ...model.overview, now: RunTimes.at(sources.now ?? 100) }),
    changes: sources.changes,
    widths: perCard(() => sources.width ?? WIDTH),
  });
}

function texts({ lines }: { readonly lines: readonly StyledLine[] }): string[] {
  return lines.map(lineText);
}

function rowsWiderThan(width: number, card: { readonly lines: readonly StyledLine[] }): string[] {
  return texts(card).filter(text => displayWidth(text) > width);
}

function failure(context: string): StageFailure {
  return { stage: 'taste', reason: 'heat verdict FAIL', context };
}

describe('Brief', () => {
  it('shows the lead paragraph alone, as markdown', () => {
    const lines = ['# Tabs', '', '## Problem', 'Add **tabs**.', '', 'More.'];

    expect(texts(cardsOf({ files: [{ name: 'brief.md', lines }] }).brief)).toEqual(['Add tabs.']);
  });

  it('shows the whole brief when it has no paragraph, and says when there is none', () => {
    const files = [{ name: 'brief.md', lines: ['# Tabs', '- one'] }];

    expect(texts(cardsOf({ files }).brief).join(' ')).toMatch(/Tabs.*one/);
    expect(texts(cardsOf().brief)).toEqual(['No brief.md yet.']);
  });
});

describe('Decisions', () => {
  it('marks each decision with a green +, and says when there is none', () => {
    const events: TaskViewSources['events'] = [{ type: 'approve', stage: 'cook', at: RunTimes.iso(0) }];
    const { decisions } = cardsOf({ events });

    expect(texts(decisions)).toEqual(['+ 2026-01-01 10:00  cook  approve  unknown']);
    expect(decisions.lines[0]?.spans[0]).toMatchObject({ text: '+', tone: 'green' });
    expect(texts(cardsOf().decisions)).toEqual(['None yet.']);
  });

  it('drops the escape sequences of a decision', () => {
    const events: TaskViewSources['events'] = [
      { type: 'pause', source: 'cli', reason: '\u001B[31mred\u001B[0m', at: RunTimes.iso(0) },
    ];

    expect(texts(cardsOf({ events }).decisions)).toEqual(['+ 2026-01-01 10:00  pause  CLI  red']);
  });
});

describe('Links', () => {
  it.each([
    { name: 'sums the costs of the runs', costs: [0.5, undefined, 0.25], subtitle: 'cost $0.75' },
    { name: 'shows - when no run reported one', costs: [undefined], subtitle: 'cost -' },
  ])('$name in the heading', ({ costs, subtitle }) => {
    const runs = costs.map((costUsd, index) =>
      RunTimes.run({ stage: 'cook', persona: 'chef', from: index * 10, to: index * 10 + 5, costUsd })
    );

    const { links } = cardsOf({ runs });

    expect(links.subtitle).toBe(subtitle);
    expect(texts(links)[0]).toBe('branch  factory/T-001');
  });
});

describe('Now', () => {
  it('names every agent at work with the time of its run, then the send-backs and the next stage', () => {
    const runs = [
      RunTimes.run({ stage: 'taste', persona: 'salt', from: 10 }),
      RunTimes.run({ stage: 'taste', persona: 'heat', from: 40 }),
    ];

    const { now } = cardsOf({ stage: 'taste', runs });

    expect(texts(now)).toEqual([
      'salt        1m30s',
      'heat        1m00s',
      'send-backs  0 of 1 used',
      'next        plate',
    ]);

    expect(now.lines[0]?.spans).toMatchObject([{ tone: 'magenta' }, { tone: 'cyan', bold: true }]);
    expect(now.lines[2]?.spans).toMatchObject([{ tone: 'dim' }, { tone: 'text' }]);
  });

  it('names the stage when it runs a command, and leaves out send-backs it cannot make', () => {
    const { now } = cardsOf({ stage: 'plate', runs: [RunTimes.run({ stage: 'plate', from: 98 })] });

    expect(texts(now)).toEqual(['plate  2s', 'next   serve']);
  });

  it('says what the task waits for when nothing runs', () => {
    expect(texts(cardsOf({ status: 'paused', stage: 'serve' }).now)).toEqual(['waits for  you to resume it']);
  });
});

describe('Sent back reason', () => {
  it('is a compact -- when no stage has failed', () => {
    const { sentBack } = cardsOf();

    expect(texts(sentBack)).toEqual(['--']);
    expect(sentBack.subtitle).toBeUndefined();
    expect(compactCards(modelOf({}))).toEqual(['sentBack']);
  });

  it('is a full card once a stage has failed', () => {
    expect(compactCards(modelOf({ lastFailure: failure('') }))).toEqual([]);
  });

  it('starts with the stage and the reason, then the findings as written', () => {
    const context = '## heat.md\n\n## Findings\n- The sauce burns\n- Stir it';
    const { sentBack } = cardsOf({ lastFailure: failure(context) });

    expect(texts(sentBack)).toEqual(['taste: heat verdict FAIL', '- The sauce burns', '- Stir it']);
    expect(sentBack.lines[0]?.spans[0]).toMatchObject({ text: 'taste:', bold: true });
  });

  it('heads the findings of each file with its name when several have some', () => {
    const context = '## salt.md\n\n## Findings\n- A pinch\n\n## heat.md\n\n## Findings\n- The sauce burns';
    const { sentBack } = cardsOf({ lastFailure: failure(context) });

    expect(texts(sentBack)).toEqual([
      'taste: heat verdict FAIL',
      'salt.md',
      '- A pinch',
      'heat.md',
      '- The sauce burns',
    ]);

    expect(sentBack.lines[1]?.spans[0]?.tone).toBe('dim');
  });

  it('keeps the words of a reason with several lines apart', () => {
    const lastFailure = { ...failure(''), reason: 'Cannot apply:\n  bad check' };

    expect(texts(cardsOf({ lastFailure }).sentBack)).toEqual(['taste: Cannot apply: bad check']);
  });

  it.each([
    { status: 'blocked', stage: 'taste', subtitle: 'blocked, not sent back' },
    { status: 'blocked', stage: 'cook', subtitle: undefined },
    { status: 'running', stage: 'taste', subtitle: undefined },
  ] as const)('reads "$subtitle" for a task that is $status at $stage', ({ status, stage, subtitle }) => {
    expect(cardsOf({ status, stage, lastFailure: failure('') }).sentBack.subtitle).toBe(subtitle);
  });

  it('has no subtitle when the stage sent the task back and then ended in an error', () => {
    const { sentBack } = cardsOf({ status: 'failed', stage: 'taste', lastFailure: failure('') });

    expect(texts(sentBack)).toEqual(['taste: heat verdict FAIL']);
    expect(sentBack.subtitle).toBeUndefined();
  });

  it('expands the tabs of a finding before it wraps the line', () => {
    const context = '## heat.md\n\n## Findings\n- Too hot:\n\tif (hot)\tstir();';
    const { sentBack } = cardsOf({ lastFailure: failure(context), width: 20 });

    expect(texts(sentBack).slice(-2)).toEqual(['    if (hot)   ', '  stir();']);
    expect(rowsWiderThan(20, sentBack)).toEqual([]);
  });

  it('drops the escape sequences and control characters of the reason and the findings', () => {
    const context = '## heat.md\n\n## Findings\n- The \u001B[31msauce\u001B[0m\u0007 burns';
    const lastFailure = { ...failure(context), reason: 'heat \u001B[1mverdict\u001B[0m\u0008 FAIL' };

    expect(texts(cardsOf({ lastFailure }).sentBack)).toEqual(['taste: heat verdict FAIL', '- The sauce burns']);
  });
});

describe('Changes', () => {
  function read(changes: Partial<WorktreeChanges>): WorktreeChangesRead {
    return { kind: 'read', changes: { committed: [], uncommitted: [], ...changes } };
  }

  it.each<{ text: string; tone: string; changes: WorktreeChangesRead | undefined }>([
    { text: 'Reading changes...', tone: 'dim', changes: undefined },
    { text: 'No changes yet.', tone: 'dim', changes: read({}) },
    { text: 'The worktree is gone.', tone: 'dim', changes: { kind: 'no-worktree' } },
    { text: 'Could not read the changes.', tone: 'red', changes: { kind: 'failed' } },
  ])('says "$text"', ({ text, tone, changes }) => {
    expect(cardsOf({ changes }).changes.lines).toMatchObject([{ spans: [{ text, tone }] }]);
  });

  it('shows the totals, the three directories with the most changes in columns, and how many more there are', () => {
    const committed = [
      { path: 'src/engine/a.ts', insertions: 700, deletions: 89 },
      { path: 'src/engine/b.ts', insertions: 46, deletions: 100 },
      { path: 'src/config/a.ts', insertions: 386, deletions: 25 },
      { path: 'docs/a.md', insertions: 20, deletions: 0 },
      { path: 'README.md', insertions: 1, deletions: 1 },
    ];

    const { changes } = cardsOf({ changes: read({ committed }) });

    expect(texts(changes)).toEqual([
      '5 files  +1153 -215',
      'src/engine  2 files  +746 -189',
      'src/config  1 file   +386  -25',
      'docs        1 file    +20   -0',
      '1 more directory',
    ]);

    expect(changes.lines[0]?.spans.map(({ tone }) => tone)).toEqual(['text', 'green', 'text', 'red']);
  });

  it('keeps the counts of a directory whose name does not fit', () => {
    const committed = [{ path: 'packages/a-very-long-package-name/a.ts', insertions: 5, deletions: 2 }];

    const { changes } = cardsOf({ changes: read({ committed }), width: 30 });

    expect(texts(changes)[1]).toBe('packages/a-v...  1 file  +5 -2');
  });

  it('expands the tabs and drops the escape sequences of a directory name before it aligns the counts', () => {
    const committed = [
      { path: 'a\tb\u001B[31mc\u001B[0m/a.ts', insertions: 5, deletions: 2 },
      { path: 'docs/a.md', insertions: 1, deletions: 0 },
    ];

    const { changes } = cardsOf({ changes: read({ committed }), width: 22 });

    expect(texts(changes).slice(1)).toEqual(['a   bc  1 file  +5 -2', 'docs    1 file  +1 -0']);
    expect(rowsWiderThan(22, changes)).toEqual([]);
  });
});

describe('every card', () => {
  it.each([1, 8, 20, 36])('fits %i columns', width => {
    const cards = cardsOf({
      width,
      stage: 'taste',
      runs: [RunTimes.run({ stage: 'taste', persona: 'salt', from: 10 })],
      lastFailure: failure('## heat.md\n\n## Findings\n- The sauce burns at full heat'),
      changes: {
        kind: 'read',
        changes: { committed: [{ path: 'src/engine/a.ts', insertions: 700, deletions: 89 }], uncommitted: [] },
      },
    });

    const tooWide = Object.values(cards).flatMap(card => texts(card).filter(text => text.length > width));

    expect(tooWide).toEqual([]);
  });
});
