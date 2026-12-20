import { describe, expect, it } from 'vitest';

import type { InboxEvent, TaskState } from '../../tasks/task-state.js';
import type { StageResult } from '../engine-contracts.js';

import { EngineFixtures, FIXTURE_NOW } from '../../testing/engine-fixtures.js';
import { requireStage } from '../workflow/stage-lookup.js';
import { applyInboxEvent, applyStageResult, isWaitingPass, passGateOf } from './transitions.js';

const workflow = EngineFixtures.standardWorkflow();
const AT = '2026-01-01T12:00:00.000Z';
const PAUSE: InboxEvent = { type: 'pause', at: AT };
const RESUME: InboxEvent = { type: 'resume', at: AT };
const FAIL: StageResult = { kind: 'fail', reason: 'verdict FAIL', failureContext: 'fix the bug' };

const CONFLICT: StageResult = {
  kind: 'conflict',
  reason: 'rebase conflict',
  files: ['a.ts'],
  failureContext: 'a.ts conflicts',
};

/** Applies the results and events in order. */
function after(task: TaskState, ...steps: readonly (InboxEvent | StageResult)[]): TaskState {
  return steps.reduce(
    (state, step) =>
      'kind' in step
        ? applyStageResult({ task: state, workflow, result: step, now: FIXTURE_NOW })
        : applyInboxEvent({ task: state, workflow, event: step, now: FIXTURE_NOW }).task,
    task
  );
}

/** A task whose stage runs because of a reply at its gate. */
function replied(overrides: Partial<TaskState> = {}): TaskState {
  return EngineFixtures.task({ stage: 'review', repliedStage: overrides.stage ?? 'review', ...overrides });
}

describe('the stage a reply was sent to', () => {
  it('is recorded by the reply', () => {
    const waiting = EngineFixtures.task({ stage: 'review', status: 'awaiting_gate' });

    const revised = after(waiting, { type: 'reply', stage: 'review', text: 'again', at: AT });

    expect(revised).toMatchObject({ status: 'ready', stage: 'review', repliedStage: 'review' });
  });

  it.each<{ name: string; task?: TaskState; steps: (InboxEvent | StageResult)[] }>([
    { name: 'a stopped run and a resume', steps: [{ kind: 'stopped' }, RESUME] },
    { name: 'a run error and a resume', steps: [{ kind: 'error', reason: 'exited with code 2' }, RESUME] },
    {
      name: 'a blocked run and a resume',
      steps: [{ kind: 'blocked', reason: 'no signing key', failureContext: 'no key' }, RESUME],
    },
    { name: 'a fail beyond maxLoops and a resume', task: replied({ loops: { review: 2 } }), steps: [FAIL, RESUME] },
    { name: 'a pause and a resume', steps: [PAUSE, RESUME] },
    { name: 'a pause and a resume from the same stage', steps: [PAUSE, { ...RESUME, from: 'review' }] },
  ])('stays after $name', ({ task = replied(), steps }) => {
    expect(after(task, ...steps)).toMatchObject({ status: 'ready', stage: 'review', repliedStage: 'review' });
  });

  it.each<{
    name: string;
    task?: TaskState;
    steps: (InboxEvent | StageResult)[];
    rests: Pick<TaskState, 'stage' | 'status'>;
  }>([
    {
      name: 'the stage waits at its gate again',
      steps: [{ kind: 'pass' }],
      rests: { stage: 'review', status: 'awaiting_gate' },
    },
    { name: 'the stage is skipped', steps: [{ kind: 'skipped' }], rests: { stage: 'pr', status: 'ready' } },
    {
      name: 'no change is needed',
      steps: [{ kind: 'no-changes', persona: 'reviewer', reason: 'works as designed' }],
      rests: { stage: 'pr', status: 'ready' },
    },
    { name: 'a fail goes back to onFail', steps: [FAIL], rests: { stage: 'build', status: 'ready' } },
    {
      name: 'a conflict goes back to onFail',
      task: replied({ stage: 'pr' }),
      steps: [CONFLICT],
      rests: { stage: 'build', status: 'ready' },
    },
    {
      name: 'the last stage passes',
      task: replied({ stage: 'cleanup' }),
      steps: [{ kind: 'pass' }],
      rests: { stage: 'cleanup', status: 'done' },
    },
    {
      name: 'the task is cancelled',
      steps: [{ type: 'cancel', source: 'cli', at: AT }],
      rests: { stage: 'review', status: 'cancelled' },
    },
    {
      name: 'a person ends the paused task',
      steps: [PAUSE, { type: 'done', source: 'cli', reason: 'already fixed', at: AT }],
      rests: { stage: 'review', status: 'ready' },
    },
    {
      name: 'the task resumes from an earlier stage',
      steps: [PAUSE, { ...RESUME, from: 'build' }],
      rests: { stage: 'build', status: 'ready' },
    },
  ])('is dropped when $name', ({ task = replied(), steps, rests }) => {
    const moved = after(task, ...steps);

    expect(moved).toMatchObject(rests);
    expect(moved).not.toHaveProperty('repliedStage');
  });
});

const ANSWER_TEXT = 'Answers to the gate questions:\n- Which format? -> CSV';

const ANSWERS: InboxEvent = {
  type: 'reply',
  stage: 'review',
  text: ANSWER_TEXT,
  at: AT,
  answers: [{ id: 'format', question: 'Which format?', choices: ['CSV'] }],
};

function waitingAtReview(): TaskState {
  return EngineFixtures.task({ stage: 'review', status: 'awaiting_gate' });
}

describe('answers sent to a gate', () => {
  it('revise the stage once', () => {
    const revised = after(waitingAtReview(), ANSWERS);

    expect(revised).toMatchObject({ status: 'ready', stage: 'review', repliedWithAnswers: true });
  });

  it('move the task past the gate when the revision passes', () => {
    const moved = after(waitingAtReview(), ANSWERS, { kind: 'pass' });

    expect(moved).toMatchObject({ status: 'ready', stage: 'pr' });
    expect(moved).not.toHaveProperty('repliedWithAnswers');
  });

  it('leave the task at the gate when fac holds the revision', () => {
    const held: StageResult = { kind: 'pass', needsHuman: true, gateHeldByFac: true, gateNote: 'Proposes 2 tasks' };

    const moved = after(waitingAtReview(), ANSWERS, held);

    expect(moved).toMatchObject({ status: 'awaiting_gate', stage: 'review', gateHeldByFac: true });
    expect(moved).not.toHaveProperty('repliedWithAnswers');
  });

  it('tell the driver the revision will not wait', () => {
    const revised = after(waitingAtReview(), ANSWERS);
    const stage = requireStage(workflow, 'review');

    expect(isWaitingPass(stage, { kind: 'pass' }, passGateOf(revised, workflow))).toBe(false);
    expect(isWaitingPass(stage, { kind: 'pass', gateHeldByFac: true }, passGateOf(revised, workflow))).toBe(true);
  });

  it('move the task past the gate after a pause and a resume', () => {
    const moved = after(waitingAtReview(), ANSWERS, PAUSE, RESUME, { kind: 'pass' });

    expect(moved).toMatchObject({ status: 'ready', stage: 'pr' });
  });

  it('are dropped when the revision fails back to onFail', () => {
    const moved = after(waitingAtReview(), ANSWERS, FAIL);

    expect(moved).toMatchObject({ status: 'ready', stage: 'build' });
    expect(moved).not.toHaveProperty('repliedWithAnswers');
  });

  it('are dropped when the task resumes from an earlier stage', () => {
    const moved = after(waitingAtReview(), ANSWERS, PAUSE, { ...RESUME, from: 'build' });

    expect(moved).not.toHaveProperty('repliedWithAnswers');
  });

  it('are dropped when the task resumes from the same stage', () => {
    const resumed = after(waitingAtReview(), ANSWERS, PAUSE, { ...RESUME, from: 'review' });

    expect(resumed).toMatchObject({ status: 'ready', stage: 'review', repliedStage: 'review' });
    expect(resumed).not.toHaveProperty('repliedWithAnswers');
    expect(after(resumed, { kind: 'pass' })).toMatchObject({ status: 'awaiting_gate', stage: 'review' });
  });

  it('move the task past the gate once a path hold on the revision is approved', () => {
    const pathHold: StageResult = { kind: 'path-hold', contents: { 'a.sql': 'a.sql@1' } };
    const approve: InboxEvent = { type: 'approve', stage: 'review', at: AT };

    const approved = after(waitingAtReview(), ANSWERS, pathHold, approve);

    expect(approved).toMatchObject({ status: 'ready', stage: 'review', repliedWithAnswers: true });
    expect(approved.pendingFeedback).toBe(ANSWER_TEXT);
    expect(after(approved, { kind: 'pass' })).toMatchObject({ status: 'ready', stage: 'pr' });
  });
});

describe('answers sent to a gate whose stage retries a failure', () => {
  const retrying = EngineFixtures.workflow({
    stages: [
      { name: 'plan', description: 'Plan', persona: 'planner', gate: 'human', escalate: [{ after: 1, model: 'opus' }] },
      { name: 'cleanup', description: 'Clean up', action: 'cleanup' },
    ],
  });

  it('are dropped when the retry replaces the answer text with the failure', () => {
    const waiting = EngineFixtures.task({ stage: 'plan', status: 'awaiting_gate' });
    const answers: InboxEvent = { ...ANSWERS, stage: 'plan' };

    const revised = applyInboxEvent({ task: waiting, workflow: retrying, event: answers, now: FIXTURE_NOW }).task;
    const retried = applyStageResult({ task: revised, workflow: retrying, result: FAIL, now: FIXTURE_NOW });

    expect(retried).toMatchObject({ status: 'ready', stage: 'plan', failureFeedback: 'fix the bug' });
    expect(retried).not.toHaveProperty('pendingFeedback');
    expect(retried).not.toHaveProperty('repliedWithAnswers');
  });
});

describe('a reply without answers', () => {
  it('waits at the gate again when the revision passes', () => {
    const reply: InboxEvent = { type: 'reply', stage: 'review', text: 'tighten the summary', at: AT };

    const moved = after(waitingAtReview(), reply, { kind: 'pass' });

    expect(moved).toMatchObject({ status: 'awaiting_gate', stage: 'review' });
    expect(moved).not.toHaveProperty('repliedWithAnswers');
  });
});
