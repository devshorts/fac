import { describe, expect, it } from 'vitest';

import type { StageAgentTiming, StageRunTiming, StageTiming } from './stage-timeline.js';

import {
  agentSegments,
  currentStageDetail,
  isStillCounting,
  runSegments,
  shorterTimelineSummaries,
  stageRemark,
  timelineSummary,
} from './stage-bars.js';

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

function stage(timing: Partial<StageTiming> = {}): StageTiming {
  return {
    stage: 'cook',
    state: 'done',
    wallMs: 60_000,
    runCount: 1,
    sendBacks: 0,
    usage: {},
    models: ['default'],
    runs: [],
    agents: [],
    ...timing,
  };
}

describe('runSegments', () => {
  it('alternates shades, and marks runs after a send-back and the run in progress', () => {
    const afterSendBack = { afterSendBack: true };

    const segments = runSegments([
      runFor(10),
      runFor(20),
      runFor(30, afterSendBack),
      runFor(40, { ...afterSendBack, state: 'running' }),
    ]);

    expect(segments).toEqual([
      { ms: 10_000, tone: 'greenDark', runId: 'r' },
      { ms: 20_000, tone: 'green', runId: 'r' },
      { ms: 30_000, tone: 'yellow', runId: 'r' },
      { ms: 40_000, tone: 'cyan', runId: 'r' },
    ]);
  });

  it('joins setup to the run after it, and shows it alone until that run starts', () => {
    const setup = runFor(5, { kind: 'setup', runId: 'setup' });

    expect(runSegments([setup, runFor(10), setup])).toEqual([
      { ms: 15_000, tone: 'greenDark', runId: 'r' },
      { ms: 5000, tone: 'green', runId: 'setup' },
    ]);
  });
});

describe('agentSegments', () => {
  it.each<{ state: StageAgentTiming['state']; tone: string }>([
    { state: 'passed', tone: 'greenDark' },
    { state: 'stopped', tone: 'greenDark' },
    { state: 'failed', tone: 'red' },
    { state: 'running', tone: 'cyan' },
  ])('draws one $tone segment for an agent that $state', ({ state, tone }) => {
    expect(agentSegments({ persona: 'salt', wallMs: 1000, state })).toEqual([{ ms: 1000, tone }]);
  });

  it('draws none for an agent that never ran', () => {
    expect(agentSegments({ persona: 'salt', wallMs: undefined, state: 'waiting' })).toEqual([]);
  });
});

describe('isStillCounting', () => {
  it('holds while a run of the stage is in progress', () => {
    expect(isStillCounting(stage({ runs: [runFor(1), runFor(1, { state: 'running' })] }))).toBe(true);
    expect(isStillCounting(stage({ runs: [runFor(1), runFor(1, { state: 'stopped' })] }))).toBe(false);
  });
});

describe('stageRemark', () => {
  it.each<{ timing: Partial<StageTiming>; remark: string | undefined }>([
    { timing: {}, remark: undefined },
    { timing: { runCount: 2 }, remark: '2 runs' },
    { timing: { runCount: 2, models: ['opus', 'sonnet (low)'] }, remark: '2 runs (opus, sonnet (low))' },
    { timing: { sendBacks: 1 }, remark: 'sent back once' },
    { timing: { runCount: 2, sendBacks: 3 }, remark: '2 runs, sent back 3 times' },
    { timing: { runCount: 2, sendBacks: 1, state: 'current' }, remark: 'sent back once' },
    { timing: { runCount: 2, state: 'current' }, remark: undefined },
  ])('is $remark for $timing', ({ timing, remark }) => {
    expect(stageRemark(stage(timing))).toBe(remark);
  });
});

describe('currentStageDetail', () => {
  const usage = { inputTokens: 1_234_567, outputTokens: 12_345, cacheReadTokens: 950 };

  it('gives the run count and tokens of the current stage', () => {
    const current = stage({ state: 'current', usage });

    expect(currentStageDetail(current)).toBe('1 run, 1.2M in, 12.3K out, 950 cache read');
    expect(currentStageDetail({ ...current, runCount: 3 })).toBe('3 runs, 1.2M in, 12.3K out, 950 cache read');
  });

  it('is undefined for another stage and before the first run', () => {
    expect(currentStageDetail(stage({ usage }))).toBeUndefined();
    expect(currentStageDetail(stage({ state: 'current', runCount: 0 }))).toBeUndefined();
  });
});

describe('timelineSummary', () => {
  it('gives working time, waiting time and cost', () => {
    const timeline = { stages: [], workingMs: 70_000, waitingMs: 30_000, usage: { costUsd: 1.2 } };

    expect(timelineSummary(timeline)).toBe('1m10s working, 30s waiting, cost $1.20');
    expect(timelineSummary({ ...timeline, usage: {} })).toBe('1m10s working, 30s waiting, cost -');
  });
});

describe('shorterTimelineSummaries', () => {
  it('drops the cost, then the waiting time, then the working time', () => {
    const timeline = { stages: [], workingMs: 70_000, waitingMs: 30_000, usage: { costUsd: 1.2 } };

    expect(shorterTimelineSummaries(timeline)).toEqual(['1m10s working, 30s waiting', '1m10s working', '']);
  });
});
