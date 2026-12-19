import { describe, expect, it } from 'vitest';

import { taskView, type TaskViewOptions, tuiTestConfig } from '../testing/fake-factory-app.js';
import { RunTimes } from '../testing/run-times.js';
import { TastingWorkflow } from '../testing/tasting-workflow.js';
import { currentWork } from './current-work.js';
import { buildStageTimeline } from './stage-timeline.js';

function workOf(options: TaskViewOptions, config = new TastingWorkflow().config()) {
  const view = taskView('T-001', options);
  const { stages } = buildStageTimeline({ view, config, events: [], now: RunTimes.at(300) });

  return currentWork({ view, config, stages });
}

describe('currentWork', () => {
  it('names each persona at work with the time of its run alone', () => {
    const work = workOf({
      status: 'running',
      stage: 'taste',
      runs: [
        RunTimes.run({ stage: 'taste', persona: 'salt', from: 0, to: 60 }),
        RunTimes.run({ stage: 'taste', persona: 'heat', from: 100 }),
        RunTimes.run({ stage: 'taste', persona: 'sour', from: 240 }),
      ],
    });

    expect(work).toEqual({
      running: [
        { name: 'heat', elapsedMs: 200_000 },
        { name: 'sour', elapsedMs: 60_000 },
      ],
      waitsFor: undefined,
      sendBacks: { used: 0, max: 1 },
      next: 'plate',
    });
  });

  it('names the stage of a command in progress, which has no send-backs without onFail', () => {
    const work = workOf({ status: 'running', stage: 'plate', runs: [RunTimes.run({ stage: 'plate', from: 290 })] });

    expect(work).toMatchObject({
      running: [{ name: 'plate', elapsedMs: 10_000 }],
      sendBacks: undefined,
      next: 'serve',
    });
  });

  it.each<{ loops: Record<string, number>; used: number }>([
    { loops: {}, used: 0 },
    { loops: { taste: 1 }, used: 1 },
    { loops: { taste: 2 }, used: 1 },
    { loops: { cook: 1 }, used: 0 },
  ])('counts $used of 1 send-backs used with loops $loops', ({ loops, used }) => {
    expect(workOf({ status: 'running', stage: 'taste', loops }).sendBacks).toEqual({ used, max: 1 });
  });

  it('skips a stage the size of the task excludes when it names the next one', () => {
    const config = new TastingWorkflow().config();

    const stages = config.workflow.stages.map(stage =>
      stage.name === 'plate' ? { ...stage, sizes: ['large' as const] } : stage
    );

    const work = workOf(
      { status: 'running', stage: 'taste', size: { value: 'small', source: 'given' } },
      { ...config, workflow: { ...config.workflow, stages } }
    );

    expect(work.next).toBe('serve');
  });

  it.each<{ options: TaskViewOptions; waitsFor: string }>([
    { options: { status: 'awaiting_gate', stage: 'cook' }, waitsFor: 'you to approve cook' },
    { options: { status: 'brainstorming', stage: 'cook' }, waitsFor: 'you to end the brainstorm' },
    { options: { status: 'running', stale: true }, waitsFor: 'a driver: the last one stopped' },
    { options: { status: 'awaiting_gate', stage: 'cook', waitsForSlot: true }, waitsFor: 'a free slot' },
    { options: { status: 'failed', waitsForSlot: true }, waitsFor: 'a free slot' },
    { options: { status: 'running' }, waitsFor: 'the next run to start' },
    { options: { status: 'ready', driverAlive: true }, waitsFor: 'the next run to start' },
    { options: { status: 'ready' }, waitsFor: 'its turn to start' },
    { options: { status: 'ready', queueRank: 'a0' }, waitsFor: 'its turn to start' },
    {
      options: { status: 'awaiting_tasks', waitsFor: ['T-002', 'T-003'], ended: { cancelled: ['T-003'] } },
      waitsFor: 'T-002, T-003 (cancelled)',
    },
    {
      options: { status: 'awaiting_tasks', stageHold: { taskId: 'T-126', reason: 'conflict' } },
      waitsFor: 'T-126 to merge its conflict fix',
    },
    { options: { status: 'awaiting_tasks' }, waitsFor: 'its turn to start' },
    { options: { status: 'paused' }, waitsFor: 'you to resume it' },
    { options: { status: 'blocked' }, waitsFor: 'you to say what to change' },
    { options: { status: 'failed' }, waitsFor: 'you to say what to change' },
    { options: { status: 'done' }, waitsFor: 'nothing: the task is done' },
    { options: { status: 'cancelled' }, waitsFor: 'nothing: the task is cancelled' },
    { options: { status: 'split' }, waitsFor: 'nothing: the task is split' },
  ])('waits for $waitsFor', ({ options, waitsFor }) => {
    expect(workOf({ stage: 'cook', ...options })).toMatchObject({ running: [], waitsFor });
  });

  it('says what the gate is about when its key file says so', () => {
    expect(workOf({ status: 'awaiting_gate', stage: 'design' }, tuiTestConfig()).waitsFor).toBe('you to review design');
  });

  it.each([
    { status: 'done', stage: 'serve' },
    { status: 'cancelled', stage: 'cook' },
    { status: 'split', stage: 'cook' },
    { status: 'running', stage: 'serve' },
  ] as const)('has no next stage when the task is $status at $stage', ({ status, stage }) => {
    expect(workOf({ status, stage }).next).toBeUndefined();
  });

  it('names the held stage as next at a path hold, since it has not run', () => {
    expect(workOf({ status: 'awaiting_gate', stage: 'plate', pathHold: { contents: { 'a.ts': 'a.ts@1' } } }).next).toBe(
      'plate'
    );
  });

  it('has neither a next stage nor send-backs at a stage the workflow no longer has', () => {
    expect(workOf({ status: 'running', stage: 'smell' })).toMatchObject({ sendBacks: undefined, next: undefined });
  });
});
