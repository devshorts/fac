import { describe, expect, it } from 'vitest';

import type { StageAgentTiming, StageRunTiming, StageTimeline, StageTiming } from '../../views/stage-timeline.js';
import type { StyledLine } from '../text/styled-text.js';
import type { Tone } from '../text/theme.js';

import { lineText } from '../text/styled-text.js';
import { StageBarsView } from './stage-bars-view.js';

const FILLS: Partial<Record<Tone, string>> = { greenDark: 'D', green: 'G', yellow: 'Y', cyan: 'C', red: 'R' };

/** The line as text, with each filled cell as the letter of its colour. */
function drawn({ spans }: StyledLine): string {
  return spans
    .map(({ text, background }) => (background === undefined ? text : (FILLS[background] ?? '?').repeat(text.length)))
    .join('');
}

function runFor(seconds: number, timing: Partial<StageRunTiming> = {}): StageRunTiming {
  return {
    runId: 'r',
    kind: 'persona',
    persona: 'chef',
    startedAt: '2026-01-01T10:00:00.000Z',
    durationMs: seconds * 1000,
    addedMs: seconds * 1000,
    state: 'passed',
    afterSendBack: false,
    ...timing,
  };
}

function stage(name: string, runs: readonly StageRunTiming[], timing: Partial<StageTiming> = {}): StageTiming {
  return {
    stage: name,
    state: 'done',
    wallMs: runs.length === 0 ? undefined : runs.reduce((sum, { addedMs }) => sum + addedMs, 0),
    runCount: runs.length,
    sendBacks: 0,
    usage: {},
    models: ['default'],
    runs,
    agents: [],
    ...timing,
  };
}

function timeline(...stages: StageTiming[]): StageTimeline {
  return { stages, workingMs: 0, waitingMs: 0, usage: {} };
}

function draw(stages: readonly StageTiming[], size: { columns?: number; rows?: number } = {}) {
  const drawing = new StageBarsView().draw(timeline(...stages), { columns: 40, rows: 20, ...size });

  return { ...drawing, text: drawing.lines.map(drawn) };
}

const LEGEND = 'DG one shade per run  Y after a send-back  C running';

describe('StageBarsView stage rows', () => {
  it('shows - for a stage that has not run, and no legend before any has', () => {
    const { text, currentRows } = draw([
      stage('cook', [], { state: 'current' }),
      stage('taste', [], { state: 'future' }),
    ]);

    expect(text).toEqual(['> cook        -  -', '  taste       -  -']);
    expect(currentRows).toEqual({ first: 0, last: 0 });
  });

  it('scales bars to the longest stage, one segment per run', () => {
    const { text } = draw([stage('cook', [runFor(60)]), stage('taste', [runFor(60), runFor(60)])], { columns: 48 });

    expect(text.slice(0, 2)).toEqual([
      `  cook    1m00s  -  ${'D'.repeat(10)}`,
      `  taste   2m00s  -  ${'D'.repeat(10)}${'G'.repeat(10)}  2 runs`,
    ]);
  });

  it('gives the columns of absent remarks to the bars', () => {
    const { text } = draw([stage('cook', [runFor(60)])], { columns: 43 });

    expect(text[0]).toBe(`  cook   1m00s  -  ${'D'.repeat(24)}`);
  });

  it('colors runs after a send-back and the run in progress, and explains it', () => {
    const fixed = runFor(60, { afterSendBack: true });
    const running = runFor(30, { state: 'running', afterSendBack: true });

    const { text } = draw(
      [
        stage('cook', [runFor(60), fixed, running], { state: 'current' }),
        stage('taste', [runFor(30)], { state: 'future', sendBacks: 1 }),
        stage('plate', [runFor(30), runFor(30)], { state: 'future', sendBacks: 3 }),
      ],
      { columns: 62 }
    );

    expect(text).toEqual([
      '> cook    2m30s  -+ DDDDDDYYYYYYCCC',
      '    3 runs, - in, - out, - cache read',
      '  taste     30s  -  DDD              sent back once',
      '  plate   1m00s  -  DDDGGG           2 runs, sent back 3 times',
      '',
      LEGEND,
    ]);
  });

  it('joins setup to the run it precedes, and shows it alone until that run starts', () => {
    const setup = runFor(30, { kind: 'setup' });

    const { text } = draw(
      [
        stage('cook', [setup, runFor(30), setup, runFor(30)]),
        stage('taste', [runFor(60), { ...setup, addedMs: 60_000, state: 'running' }]),
      ],
      { columns: 40 }
    );

    expect(text.slice(0, 2)).toEqual([
      '  cook    2m00s  -  DDDDDDGGGGGG  4 runs',
      '  taste   2m00s  -+ DDDDDDCCCCCC  2 runs',
    ]);
  });

  it('keeps a cell for a run that added no time, and the latest runs when there are more runs than cells', () => {
    const runs = Array.from({ length: 10 }, (_, index) => runFor(index === 9 ? 0 : 6));

    const { text } = draw([stage('cook', runs), stage('taste', [runFor(0)])], { columns: 35 });

    expect(text[0]).toBe('  cook      54s  -  DGDGDGDG  10...');
    expect(text[1]).toBe('  taste      0s  -  D');
  });

  it('colors names and times by where the stage stands', () => {
    const { lines } = draw([
      stage('cook', [runFor(60)]),
      stage('taste', [runFor(60)], { state: 'current' }),
      stage('plate', [runFor(5)], { state: 'future' }),
    ]);

    const stageLines = lines.filter(line => /cook|taste|plate/.test(lineText(line)));
    const tones = stageLines.map(line => line.spans.filter(piece => /\w/.test(piece.text)));

    expect(tones).toEqual([
      [expect.objectContaining({ tone: 'green' }), expect.objectContaining({ tone: 'text' })],
      [expect.objectContaining({ tone: 'cyan', bold: true }), expect.objectContaining({ tone: 'cyan', bold: true })],
      [expect.objectContaining({ tone: 'dim' }), expect.objectContaining({ tone: 'text' })],
    ]);
  });
});

describe('StageBarsView agent rows', () => {
  const AGENTS: readonly StageAgentTiming[] = [
    { persona: 'salt', wallMs: 60_000, state: 'passed' },
    { persona: 'heat', wallMs: 30_000, state: 'failed' },
    { persona: 'sour', wallMs: 90_000, state: 'running' },
    { persona: 'acid', wallMs: 1000, state: 'stopped' },
    { persona: 'fat', wallMs: undefined, state: 'waiting' },
  ];

  const STAGES = [
    stage('cook', [runFor(180)]),
    stage('taste', [runFor(60), runFor(30), runFor(90, { state: 'running' })], { state: 'current', agents: AGENTS }),
    stage('plate', [], { state: 'future' }),
  ];

  it('draws agent rows', () => {
    const { text, currentRows } = draw(STAGES, { columns: 48 });

    expect(text.slice(0, 9)).toEqual([
      `  cook     3m00s  -  ${'D'.repeat(18)}`,
      `> taste    3m00s  -+ ${'D'.repeat(6)}GGGG${'C'.repeat(8)}`,
      '    3 runs, - in, - out, - cache read',
      `    salt   1m00s     ${'D'.repeat(6)}${' '.repeat(14)}passed`,
      `    heat     30s     RRR${' '.repeat(17)}failed`,
      `    sour   1m30s     ${'C'.repeat(9)}${' '.repeat(11)}running`,
      `    acid      1s     D${' '.repeat(19)}stopped`,
      `    fat        -     ${' '.repeat(20)}waiting`,
      '  plate        -  -',
    ]);

    expect(currentRows).toEqual({ first: 1, last: 7 });
  });

  it('draws agent rows under a done stage', () => {
    const agents: StageAgentTiming[] = [
      { persona: 'salt', wallMs: 60_000, state: 'passed' },
      { persona: 'heat', wallMs: 30_000, state: 'failed' },
    ];

    const { text } = draw(
      [stage('taste', [runFor(60), runFor(30)], { agents }), stage('plate', [runFor(10)], { state: 'current' })],
      { columns: 48 }
    );

    expect(text[1]).toMatch(/^ {4}salt {3}1m00s .*passed$/);
    expect(text[2]).toMatch(/^ {4}heat {5}30s .*failed$/);
    expect(text[3]).toMatch(/^> plate/);
  });

  it('names a scope agent after its persona and folder', () => {
    const agents: StageAgentTiming[] = [
      { persona: 'reviewer', wallMs: 60_000, state: 'passed' },
      { persona: 'reviewer', scope: 'a/b', wallMs: 30_000, state: 'passed' },
    ];

    const { text } = draw(
      [stage('review', [runFor(60)], { agents }), stage('plate', [runFor(10)], { state: 'current' })],
      { columns: 60 }
    );

    expect(text[1]).toMatch(/^ {4}reviewer {2,}1m00s /);
    expect(text[2]).toMatch(/^ {4}reviewer for a\/b {2,}30s /);
  });

  it('keeps the current rows on the current stage when an earlier stage has agent rows', () => {
    const agents: StageAgentTiming[] = [
      { persona: 'salt', wallMs: 60_000, state: 'passed' },
      { persona: 'heat', wallMs: 30_000, state: 'running' },
    ];

    const { text, currentRows } = draw([
      stage('cook', [runFor(60)]),
      stage('taste', [runFor(60), runFor(30)], { agents: AGENTS.slice(0, 2) }),
      stage('plate', [runFor(60), runFor(30, { state: 'running' })], { state: 'current', agents }),
    ]);

    expect(currentRows).toEqual({ first: 4, last: 7 });
    expect(text[4]).toMatch(/^> plate/);
  });

  it('gives each state a colour', () => {
    const { lines } = draw(STAGES, { columns: 48 });

    const states = lines.slice(3, 8).map(line => line.spans.at(-1));

    expect(states.map(piece => [piece?.text, piece?.tone])).toEqual([
      ['passed', 'green'],
      ['failed', 'red'],
      ['running', 'cyan'],
      ['stopped', 'yellow'],
      ['waiting', 'dim'],
    ]);
  });
});

describe('StageBarsView cost', () => {
  it('shows the cost of each stage, marked while a run of the stage is in progress', () => {
    const { text } = draw(
      [
        stage('cook', [runFor(60)], { usage: { costUsd: 12.5 } }),
        stage('taste', [runFor(30), runFor(30, { state: 'running' })], { state: 'current', usage: { costUsd: 0.256 } }),
        stage('plate', [runFor(60)]),
      ],
      { columns: 45 }
    );

    expect(text.filter(row => !row.includes(' in, ')).slice(0, 3)).toEqual([
      `  cook    1m00s  $12.50  ${'D'.repeat(20)}`,
      `> taste   1m00s   $0.26+ ${'D'.repeat(10)}${'C'.repeat(10)}`,
      `  plate   1m00s       -  ${'D'.repeat(20)}`,
    ]);
  });

  it('shows the run count and tokens of the current stage alone, under its row', () => {
    const usage = { inputTokens: 1_234_567, outputTokens: 12_345, cacheReadTokens: 345_600 };

    const { text, currentRows } = draw(
      [
        stage('cook', [runFor(60), runFor(60)], { usage }),
        stage('taste', [runFor(60), runFor(60)], { state: 'current', sendBacks: 1, usage }),
        stage('plate', [], { state: 'future' }),
      ],
      { columns: 60 }
    );

    expect(text[0]).toContain('2 runs');
    expect(text[1]).toMatch(/^> taste .*[DG] {2}sent back once$/);
    expect(text[2]).toBe('    2 runs, 1.2M in, 12.3K out, 345.6K cache read');
    expect(text[3]).toMatch(/^ {2}plate/);
    expect(currentRows).toEqual({ first: 1, last: 2 });
  });
});

describe('StageBarsView models', () => {
  const FIXED = { models: ['default', 'sonnet (low)'] };

  it('names the models of a stage that ran on more than one', () => {
    const { text } = draw(
      [
        stage('cook', [runFor(60), runFor(60)], { ...FIXED, sendBacks: 1 }),
        stage('taste', [runFor(60), runFor(60)], { ...FIXED, state: 'current' }),
        stage('plate', [runFor(60), runFor(60)], { models: ['sonnet'] }),
      ],
      { columns: 80 }
    );

    expect(text[0]).toMatch(/ {2}2 runs \(default, sonnet \(low\)\), sent back once$/);
    expect(text[2]).toBe('    2 runs (default, sonnet (low)), - in, - out, - cache read');
    expect(text[3]).toMatch(/ {2}2 runs$/);
  });

  it.each([30, 56, 76])('fits the given columns: %i', columns => {
    const runs = [runFor(60), runFor(60)];

    const { lines } = draw([stage('cook', runs, FIXED), stage('taste', runs, { ...FIXED, state: 'current' })], {
      columns,
    });

    expect(lines.map(line => lineText(line).length).filter(width => width > columns)).toEqual([]);
  });
});

describe('StageBarsView size', () => {
  const STAGES = [
    stage('a-rather-long-stage-name', [runFor(360_500), runFor(60)], { sendBacks: 12 }),
    stage('taste', [runFor(60)], {
      state: 'current',
      agents: [
        { persona: 'a-rather-long-persona-name', wallMs: 60_000, state: 'running' },
        { persona: 'salt', wallMs: undefined, state: 'waiting' },
      ],
    }),
  ];

  it.each([30, 56, 76])('fits the given columns: %i', columns => {
    const { lines } = draw(STAGES, { columns });

    expect(lines.map(line => lineText(line).length).filter(width => width > columns)).toEqual([]);
    expect(lines).toHaveLength(7);
    expect(draw(STAGES, { columns }).lines).toEqual(lines);
  });

  it('cuts the remark before the bar', () => {
    const { text } = draw([stage('cook', [runFor(60), runFor(60)], { sendBacks: 1 })], { columns: 43 });

    expect(text[0]).toBe('  cook   2m00s  -  DDDDGGGG  2 runs, sen...');
  });

  it.each([
    { rows: 4, blank: false },
    { rows: 5, blank: true },
  ])('leaves a blank row before the legend when $rows rows hold it', ({ rows, blank }) => {
    const names = ['cook', 'taste', 'plate'];

    const { text } = draw(
      names.map(name => stage(name, [runFor(60)])),
      { rows, columns: 60 }
    );

    expect(text.slice(3)).toEqual(blank ? ['', LEGEND] : [LEGEND]);
  });
});
