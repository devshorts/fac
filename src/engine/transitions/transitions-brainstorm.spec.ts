import { describe, expect, it } from 'vitest';

import type { InboxEvent, TaskState } from '../../tasks/task-state.js';
import type { InboxEffect, StageResult } from '../engine-contracts.js';

import { EngineFixtures, FIXTURE_NOW } from '../../testing/engine-fixtures.js';
import { BRAINSTORM_OPEN_WORK_WRAP_UP, BRAINSTORM_WRAP_UP, withBrainstormRequests } from './brainstorm-hold.js';
import { applyInboxEvent, applyStageResult } from './transitions.js';

const AT = '2026-01-01T12:00:00.000Z';
const NONE: InboxEffect = { kind: 'none' };
const PASS: StageResult = { kind: 'pass' };
const FAIL: StageResult = { kind: 'fail', reason: 'verdict FAIL', failureContext: 'fix the bug' };
const ON: InboxEvent = { type: 'brainstorm', on: true, at: AT };
const OFF: InboxEvent = { type: 'brainstorm', on: false, at: AT };

const CONFLICT: StageResult = {
  kind: 'conflict',
  reason: 'command exited with code 1',
  files: ['a.ts'],
  failureContext: 'rebase conflict: x',
};

/** plan -> synth (if-needed) -> build -> review (human, onFail build) -> pr (command, onFail build) -> cleanup. */
const standard = EngineFixtures.standardWorkflow();

/** The standard workflow with its brainstorm stop at build. */
const stopAtBuild = EngineFixtures.workflow({
  ...standard,
  stages: standard.stages.map(stage => (stage.name === 'build' ? { ...stage, brainstormStop: true } : stage)),
});

const planRun = EngineFixtures.run({ stage: 'plan', persona: 'planner', sessionId: 's1', startedAt: AT });

function apply(task: Partial<TaskState>, result: StageResult, workflow = stopAtBuild): TaskState {
  return applyStageResult({ task: EngineFixtures.task(task), workflow, result, now: FIXTURE_NOW });
}

function send(task: TaskState, event: InboxEvent): { task: TaskState; effect: InboxEffect } {
  return applyInboxEvent({ task, workflow: stopAtBuild, event, now: FIXTURE_NOW });
}

function heldFor(next: 'advance' | 'gate' | 'run', overrides: Partial<TaskState> = {}): TaskState {
  return EngineFixtures.task({
    status: 'brainstorming',
    brainstorm: { held: { next, talked: false } },
    runs: [planRun],
    ...overrides,
  });
}

describe('a stage result in brainstorm mode', () => {
  it.each<{ name: string; task: Partial<TaskState>; result: StageResult; next: string; stage: string }>([
    { name: 'a pass', task: { brainstorm: {} }, result: PASS, next: 'advance', stage: 'plan' },
    {
      name: 'a pass at a gate',
      task: { stage: 'review', brainstorm: {} },
      result: PASS,
      next: 'gate',
      stage: 'review',
    },
    {
      name: 'a pass at the stop',
      task: { stage: 'build', brainstorm: { untilStop: true } },
      result: PASS,
      next: 'advance',
      stage: 'build',
    },
    {
      name: 'a pass past the stop',
      task: { stage: 'pr', brainstorm: { untilStop: true } },
      result: PASS,
      next: 'advance',
      stage: 'pr',
    },
    {
      name: 'a no-changes result before the stop, which skips the stop',
      task: { brainstorm: { untilStop: true } },
      result: { kind: 'no-changes', persona: 'planner', reason: 'fine' },
      next: 'advance',
      stage: 'plan',
    },
    {
      name: 'a send-back',
      task: { stage: 'review', brainstorm: {} },
      result: FAIL,
      next: 'run',
      stage: 'build',
    },
    { name: 'a conflict', task: { stage: 'pr', brainstorm: {} }, result: CONFLICT, next: 'run', stage: 'build' },
  ])('holds after $name', ({ task, result, next, stage }) => {
    expect(apply(task, result)).toMatchObject({
      stage,
      status: 'brainstorming',
      brainstorm: { held: { next, talked: false } },
    });
  });

  it('keeps the feedback of a send-back', () => {
    expect(apply({ stage: 'review', brainstorm: {} }, FAIL).pendingFeedback).toBe('fix the bug');
  });

  it.each<{ name: string; task: Partial<TaskState>; result: StageResult; status: string }>([
    { name: 'a pass before the stop', task: { brainstorm: { untilStop: true } }, result: PASS, status: 'ready' },
    { name: 'a skipped stage', task: { brainstorm: {} }, result: { kind: 'skipped' }, status: 'ready' },
    {
      name: 'a send-back before the stop',
      task: { stage: 'review', brainstorm: { untilStop: true } },
      result: FAIL,
      status: 'ready',
    },
    { name: 'a failure without onFail', task: { brainstorm: {} }, result: FAIL, status: 'blocked' },
    { name: 'a stop', task: { brainstorm: {} }, result: { kind: 'stopped' }, status: 'paused' },
  ])('does not hold after $name and keeps the mode', ({ task, result, status }) => {
    const applied = apply(task, result);

    expect(applied.status).toBe(status);
    expect(applied.brainstorm).toEqual(task.brainstorm);
  });

  it('ends a task that passes its last stage and drops the mode', () => {
    const done = apply({ stage: 'cleanup', brainstorm: {} }, PASS);

    expect(done.status).toBe('done');
    expect(done).not.toHaveProperty('brainstorm');
  });

  it('holds at the first stage that runs personas when no stage is the stop', () => {
    const leading = EngineFixtures.workflow({
      stages: [{ name: 'fetch', description: 'Fetch', run: 'true' }, ...standard.stages],
    });

    expect(apply({ stage: 'fetch', brainstorm: { untilStop: true } }, PASS, leading).status).toBe('ready');
    expect(apply({ stage: 'plan', brainstorm: { untilStop: true } }, PASS, leading).status).toBe('brainstorming');
  });
});

describe('turning brainstorm mode on', () => {
  it('holds a task at its gate and keeps the note and the gate markers', () => {
    const gated = EngineFixtures.task({
      stage: 'review',
      status: 'awaiting_gate',
      note: 'Over the cap',
      gateHeldByFac: true,
    });

    expect(send(gated, ON)).toEqual({
      task: {
        ...gated,
        status: 'brainstorming',
        brainstorm: { held: { next: 'gate', talked: false } },
        updatedAt: FIXTURE_NOW,
      },
      effect: NONE,
    });
  });

  it('lets a queued task run up to the stop', () => {
    expect(send(EngineFixtures.queuedTask('T-001'), ON).task).toMatchObject({
      status: 'ready',
      brainstorm: { untilStop: true },
    });
  });

  it.each(['ready', 'awaiting_tasks'] as const)('holds a started task that is %s before its stage', status => {
    const { task } = send(EngineFixtures.task({ status, runs: [planRun], heldSince: AT }), ON);

    expect(task).toMatchObject({ status: 'brainstorming', brainstorm: { held: { next: 'run', talked: false } } });
    expect(task).not.toHaveProperty('heldSince');
  });

  it.each(['running', 'paused', 'blocked', 'failed'] as const)('only records the mode of a %s task', status => {
    expect(send(EngineFixtures.task({ status, runs: [planRun] }), ON).task).toMatchObject({ status, brainstorm: {} });
  });

  it.each([
    { name: 'a done task', task: EngineFixtures.task({ status: 'done' }) },
    { name: 'a cancelled task', task: EngineFixtures.task({ status: 'cancelled' }) },
    { name: 'a split task', task: EngineFixtures.task({ status: 'split' }) },
    { name: 'a held task', task: heldFor('gate') },
    { name: 'a task with the mode on', task: EngineFixtures.task({ brainstorm: { untilStop: true } }) },
  ])('changes nothing on $name', ({ task }) => {
    expect(send(task, ON)).toEqual({ task, effect: NONE });
  });
});

describe('turning brainstorm mode off', () => {
  it.each([
    { name: 'a task without it', task: EngineFixtures.task() },
    { name: 'a done task', task: EngineFixtures.task({ status: 'done' }) },
  ])('changes nothing on $name', ({ task }) => {
    expect(send(task, OFF)).toEqual({ task, effect: NONE });
  });

  it.each([
    {
      name: 'a task that is not held',
      task: EngineFixtures.task({ brainstorm: {} }),
      stage: 'plan',
      status: 'running',
    },
    { name: 'a gate', task: heldFor('gate'), stage: 'plan', status: 'awaiting_gate' },
    { name: 'a passed stage', task: heldFor('advance'), stage: 'synth', status: 'ready' },
    { name: 'a stage that has yet to run', task: heldFor('run'), stage: 'plan', status: 'ready' },
  ])('goes on from $name', ({ task, stage, status }) => {
    const ended = send(task, OFF);

    expect(ended).toMatchObject({ task: { stage, status }, effect: NONE });
    expect(ended.task).not.toHaveProperty('brainstorm');
  });

  it('keeps feedback that reached no session for the next run', () => {
    const { task } = send(
      heldFor('advance', {
        runs: [],
        pendingFeedback: 'Use leeks.',
        brainstorm: { held: { next: 'advance', talked: true } },
      }),
      OFF
    );

    expect(task).toMatchObject({ stage: 'synth', status: 'ready', pendingFeedback: 'Use leeks.' });
  });

  it('revises the stage after a talk with the open-work wrap-up when the held stage runs again', () => {
    const talked = heldFor('run', {
      brainstorm: { held: { next: 'run', talked: true } },
      pendingFeedback: 'fix the bug',
      noChanges: { by: 'planner', stage: 'plan', reason: 'fine' },
    });

    const { task, effect } = send(talked, OFF);

    expect(effect).toEqual({ kind: 'revise' });
    expect(task).toMatchObject({ stage: 'plan', status: 'ready', repliedStage: 'plan' });
    expect(task.pendingFeedback).toBe(`fix the bug\n\n${BRAINSTORM_OPEN_WORK_WRAP_UP}`);
    expect(task.pendingFeedback).not.toContain('change nothing else');
    expect(task).not.toHaveProperty('noChanges');
    expect(task).not.toHaveProperty('brainstorm');
  });

  it('sends the open-work wrap-up when feedback is open', () => {
    const talked = heldFor('advance', {
      brainstorm: { held: { next: 'advance', talked: true } },
      pendingFeedback: 'fix the bug',
    });

    const { task } = send(talked, OFF);

    expect(task.pendingFeedback).toBe(`fix the bug\n\n${BRAINSTORM_OPEN_WORK_WRAP_UP}`);
  });

  it.each(['gate', 'advance'] as const)('sends the usual wrap-up after a talk held with next %s', next => {
    const talked = heldFor(next, { brainstorm: { held: { next, talked: true } } });

    const { task, effect } = send(talked, OFF);

    expect(effect).toEqual({ kind: 'revise' });
    expect(task.pendingFeedback).toBe(BRAINSTORM_WRAP_UP);
  });

  it('drops a failed delivery', () => {
    const failed = heldFor('gate', {
      brainstorm: { held: { next: 'gate', talked: true, deliveryFailure: 'the saved session no longer exists' } },
    });

    const { task } = send(failed, OFF);

    expect(task).not.toHaveProperty('brainstorm');
  });
});

describe('other events on a held task', () => {
  it('records that the person talked', () => {
    expect(send(heldFor('gate'), { type: 'message', text: 'Why?', at: AT })).toMatchObject({
      task: { status: 'brainstorming', brainstorm: { held: { next: 'gate', talked: true } } },
      effect: { kind: 'chat', text: 'Why?' },
    });
  });

  it('clears a failed delivery when the next message arrives', () => {
    const failed = heldFor('advance', {
      brainstorm: { held: { next: 'advance', talked: true, deliveryFailure: 'the saved session no longer exists' } },
    });

    const { task } = send(failed, { type: 'message', text: 'Again?', at: AT });

    expect(task.brainstorm).toEqual({ held: { next: 'advance', talked: true } });
  });

  it.each([
    { next: 'gate', stage: 'synth' },
    { next: 'advance', stage: 'synth' },
    { next: 'run', stage: 'plan' },
  ] as const)('a done event on a hold with next $next ends the task from $stage', ({ next, stage }) => {
    const { task } = send(heldFor(next), { type: 'done', at: AT, source: 'cli', reason: 'fine' });

    expect(task).toMatchObject({ stage, status: 'ready', noChanges: { by: 'cli', stage: 'plan', reason: 'fine' } });
    expect(task).not.toHaveProperty('brainstorm');
  });

  it('a cancel ends the task and the mode', () => {
    const { task } = send(heldFor('gate'), { type: 'cancel', at: AT, source: 'cli' });

    expect(task.status).toBe('cancelled');
    expect(task).not.toHaveProperty('brainstorm');
  });

  it.each<InboxEvent>([
    { type: 'approve', stage: 'plan', at: AT },
    { type: 'reply', stage: 'plan', text: 'No', at: AT },
    { type: 'split', stage: 'plan', tasks: ['T-002'], at: AT },
    { type: 'pause', at: AT },
    { type: 'stop', at: AT },
    { type: 'resume', at: AT },
  ])('ignores $type', event => {
    const held = heldFor('gate');

    expect(send(held, event)).toEqual({ task: held, effect: NONE });
  });
});

describe('a hold and its end', () => {
  const fixing: Partial<TaskState> = {
    stage: 'build',
    conflictFix: { stage: 'pr', skips: ['review'] },
    lowEffortFixes: { build: 'active' },
  };

  it.each<{ name: string; task: Partial<TaskState>; result: StageResult }>([
    { name: 'a pass with pending fixes', task: fixing, result: PASS },
    {
      name: 'a no-changes result with pending fixes',
      task: fixing,
      result: { kind: 'no-changes', persona: 'builder', reason: 'fine' },
    },
    {
      name: 'a pass into the stage that conflicted',
      task: { ...fixing, conflictFix: { stage: 'review', skips: ['synth'] } },
      result: PASS,
    },
  ])('keep what an unheld $name settles', ({ task, result }) => {
    const held = apply({ ...task, brainstorm: {} }, result);

    expect(held.status).toBe('brainstorming');
    expect(send(held, OFF).task).toEqual(apply(task, result));
  });

  it('a reply before the toggle waits as feedback for a fresh run', () => {
    const gated = EngineFixtures.task({ stage: 'plan', status: 'awaiting_gate', runs: [planRun] });

    const replied = send(gated, { type: 'reply', stage: 'plan', text: 'Use leeks.', at: AT }).task;
    const held = send(replied, ON).task;

    expect(held).toMatchObject({ brainstorm: { held: { next: 'run', talked: false } }, pendingFeedback: 'Use leeks.' });
    expect(send(held, OFF)).toMatchObject({ task: { status: 'ready', pendingFeedback: 'Use leeks.' }, effect: NONE });
  });
});

describe('withBrainstormRequests', () => {
  it.each<{ name: string; before: TaskState['brainstorm']; events: InboxEvent[]; after: TaskState['brainstorm'] }>([
    { name: 'on', before: undefined, events: [ON], after: {} },
    { name: 'on while it is on', before: { untilStop: true }, events: [ON], after: { untilStop: true } },
    { name: 'off', before: { untilStop: true }, events: [OFF], after: undefined },
    { name: 'off, then on', before: { untilStop: true }, events: [OFF, ON], after: {} },
    { name: 'on, then off', before: undefined, events: [ON, OFF], after: undefined },
  ])('$name', ({ before, events, after }) => {
    const task = EngineFixtures.task(before === undefined ? {} : { brainstorm: before });

    expect(withBrainstormRequests(task, events).brainstorm).toEqual(after);
  });
});
