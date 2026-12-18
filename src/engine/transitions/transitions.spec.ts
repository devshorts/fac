import { describe, expect, it } from 'vitest';

import type { InboxEffect, StageResult } from '../engine-contracts.js';

import { type InboxEvent, type TaskState, TaskStatusSchema } from '../../tasks/task-state.js';
import { EngineFixtures, FIXTURE_CREATED_AT, FIXTURE_NOW } from '../../testing/engine-fixtures.js';
import { FactoryError } from '../errors.js';
import { applyInboxEvent, applyStageResult, waitsAtGate } from './transitions.js';

const workflow = EngineFixtures.standardWorkflow();
const AT = '2026-01-01T12:00:00.000Z';

function stageResult(task: TaskState, result: StageResult): TaskState {
  return applyStageResult({ task, workflow, result, now: FIXTURE_NOW });
}

function inbox(task: TaskState, event: InboxEvent): { task: TaskState; effect: InboxEffect } {
  return applyInboxEvent({ task, workflow, event, now: FIXTURE_NOW });
}

interface StageCase {
  name: string;
  task: Partial<TaskState>;
  result: StageResult;
  expected: Partial<TaskState>;
}

interface InboxCase {
  name: string;
  task: Partial<TaskState>;
  event: InboxEvent;
  expected: Partial<TaskState>;
  effect: InboxEffect;
  absent?: Array<keyof TaskState>;
}

const NONE: InboxEffect = { kind: 'none' };

const CONFLICT: Extract<StageResult, { kind: 'conflict' }> = {
  kind: 'conflict',
  reason: 'command exited with code 1',
  files: ['a.ts', 'b.ts'],
  failureContext: 'rebase conflict: x; conflicting files:\na.ts\nb.ts',
};

const FAIL: Extract<StageResult, { kind: 'fail' }> = {
  kind: 'fail',
  reason: 'verdict FAIL',
  failureContext: 'fix the bug',
};

describe('applyStageResult', () => {
  const cases: StageCase[] = [
    {
      name: 'pass at auto gate advances to the next stage',
      task: { stage: 'plan' },
      result: { kind: 'pass' },
      expected: { stage: 'synth', status: 'ready' },
    },
    {
      name: 'pass at human gate waits even when needsHuman is false',
      task: { stage: 'review' },
      result: { kind: 'pass', needsHuman: false },
      expected: { stage: 'review', status: 'awaiting_gate' },
    },
    {
      name: 'pass at if-needed gate with needsHuman true waits',
      task: { stage: 'synth' },
      result: { kind: 'pass', needsHuman: true },
      expected: { stage: 'synth', status: 'awaiting_gate' },
    },
    {
      name: 'pass at if-needed gate with missing needsHuman waits',
      task: { stage: 'synth' },
      result: { kind: 'pass' },
      expected: { stage: 'synth', status: 'awaiting_gate' },
    },
    {
      name: 'pass at if-needed gate with needsHuman false advances',
      task: { stage: 'synth' },
      result: { kind: 'pass', needsHuman: false },
      expected: { stage: 'build', status: 'ready' },
    },
    {
      name: 'pass at the last stage is done',
      task: { stage: 'cleanup' },
      result: { kind: 'pass' },
      expected: { stage: 'cleanup', status: 'done' },
    },
    {
      name: 'error fails the task with the reason',
      task: { stage: 'build' },
      result: { kind: 'error', reason: 'exit 2' },
      expected: { stage: 'build', status: 'failed', note: 'exit 2' },
    },
    {
      name: 'stopped pauses the task',
      task: { stage: 'build' },
      result: { kind: 'stopped' },
      expected: { stage: 'build', status: 'paused', note: 'stopped by user' },
    },
    {
      name: 'fail without onFail blocks',
      task: { stage: 'plan' },
      result: { kind: 'fail', reason: 'did not write plan.md', failureContext: 'ctx' },
      expected: { stage: 'plan', status: 'blocked', note: 'did not write plan.md' },
    },
    {
      name: 'first fail with onFail loops back with feedback',
      task: { stage: 'review' },
      result: { kind: 'fail', reason: 'verdict FAIL', failureContext: 'fix the bug' },
      expected: { stage: 'build', status: 'ready', loops: { review: 1 }, pendingFeedback: 'fix the bug' },
    },
    {
      name: 'fail reaching maxLoops still loops back',
      task: { stage: 'review', loops: { review: 1 } },
      result: { kind: 'fail', reason: 'verdict FAIL', failureContext: 'again' },
      expected: { stage: 'build', status: 'ready', loops: { review: 2 }, pendingFeedback: 'again' },
    },
    {
      name: 'fail beyond maxLoops blocks',
      task: { stage: 'review', loops: { review: 2 } },
      result: { kind: 'fail', reason: 'verdict FAIL', failureContext: 'again' },
      expected: { stage: 'review', status: 'blocked', loops: { review: 3 } },
    },
    {
      name: 'command stage honors its own maxLoops',
      task: { stage: 'pr', loops: { pr: 1 } },
      result: { kind: 'fail', reason: 'push failed', failureContext: 'tail' },
      expected: { stage: 'pr', status: 'blocked', loops: { pr: 2 } },
    },
    {
      name: 'plain fail still blocks on loops while conflicts are counted',
      task: { stage: 'pr', loops: { pr: 1 }, conflictLoops: { pr: 3 } },
      result: { kind: 'fail', reason: 'push failed', failureContext: 'tail' },
      expected: { stage: 'pr', status: 'blocked', loops: { pr: 2 }, conflictLoops: { pr: 3 } },
    },
    {
      name: 'first conflict loops back without counting against maxLoops',
      task: { stage: 'pr' },
      result: CONFLICT,
      expected: {
        stage: 'build',
        status: 'ready',
        loops: {},
        conflictLoops: { pr: 1 },
        pendingFeedback: CONFLICT.failureContext,
      },
    },
    {
      name: 'second conflict past maxLoops still loops back',
      task: { stage: 'pr', conflictLoops: { pr: 1 } },
      result: CONFLICT,
      expected: { stage: 'build', status: 'ready', loops: {}, conflictLoops: { pr: 2 } },
    },
    {
      name: 'conflict beyond conflictLoops blocks naming the files',
      task: { stage: 'pr', conflictLoops: { pr: 2 } },
      result: CONFLICT,
      expected: {
        stage: 'pr',
        status: 'blocked',
        conflictLoops: { pr: 3 },
        note: 'rebase conflict persisted after 3 attempts; conflicting files: a.ts, b.ts',
      },
    },
    {
      name: 'conflict without onFail blocks with the reason',
      task: { stage: 'plan' },
      result: CONFLICT,
      expected: { stage: 'plan', status: 'blocked', note: 'command exited with code 1' },
    },
    {
      name: 'pass resets the conflict count for the stage',
      task: { stage: 'pr', conflictLoops: { pr: 3, merge: 1 } },
      result: { kind: 'pass' },
      expected: { stage: 'cleanup', status: 'ready', conflictLoops: { pr: 0, merge: 1 } },
    },
    {
      name: 'cleanup stage fail blocks',
      task: { stage: 'cleanup' },
      result: { kind: 'fail', reason: 'worktree has uncommitted changes', failureContext: '' },
      expected: { stage: 'cleanup', status: 'blocked', note: 'worktree has uncommitted changes' },
    },
  ];

  it.each(cases)('$name', ({ task, result, expected }) => {
    const before = EngineFixtures.task(task);

    const after = stageResult(before, result);

    expect(after).toMatchObject({ ...expected, updatedAt: FIXTURE_NOW });
  });

  it('clears pendingFeedback and note when a pass advances', () => {
    const before = EngineFixtures.task({ stage: 'build', pendingFeedback: 'fix it', note: 'old' });

    const after = stageResult(before, { kind: 'pass' });

    expect(after.pendingFeedback).toBeUndefined();
    expect(after.note).toBeUndefined();
  });

  it('clears pendingFeedback when a pass waits at the gate and names the stage in the note', () => {
    const before = EngineFixtures.task({ stage: 'review', pendingFeedback: 'fix it' });

    const after = stageResult(before, { kind: 'pass' });

    expect(after.pendingFeedback).toBeUndefined();
    expect(after.note).toContain('review');
  });

  it('keeps the gate note on one line', () => {
    const after = stageResult(EngineFixtures.task({ stage: 'review' }), { kind: 'pass' });

    expect(after.note).toBe('Approve or reply to continue past "review"');
  });

  it('appends gateNote to the gate note on the same line', () => {
    const after = stageResult(EngineFixtures.task({ stage: 'review' }), { kind: 'pass', gateNote: 'Read x.md.' });

    expect(after.note).toBe('Approve or reply to continue past "review". Read x.md.');
  });

  it('uses stageNote in place of the generic note at a human gate', () => {
    const after = stageResult(EngineFixtures.task({ stage: 'review' }), { kind: 'pass', stageNote: 'X' });

    expect(after.note).toBe('X');
  });

  it('appends the persona gateNote to stageNote', () => {
    const after = stageResult(EngineFixtures.task({ stage: 'review' }), {
      kind: 'pass',
      stageNote: 'X',
      gateNote: 'Y',
    });

    expect(after.note).toBe('X. Y');
  });

  it('ignores gateNote when the pass advances', () => {
    const after = stageResult(EngineFixtures.task({ stage: 'plan' }), { kind: 'pass', gateNote: 'Read x.md.' });

    expect(after).toMatchObject({ stage: 'synth', status: 'ready' });
    expect(after.note).toBeUndefined();
  });

  it('a pass of a stage with an agent drops branchMoved', () => {
    const before = EngineFixtures.task({ stage: 'review', branchMoved: true });

    expect(stageResult(before, { kind: 'pass' })).not.toHaveProperty('branchMoved');
  });

  it.each<{ name: string; stage: string; result: StageResult }>([
    { name: 'a pass of a command stage', stage: 'pr', result: { kind: 'pass' } },
    { name: 'a skipped stage with an agent', stage: 'review', result: { kind: 'skipped' } },
    { name: 'a fail of a stage with an agent', stage: 'review', result: FAIL },
  ])('$name keeps branchMoved', ({ stage, result }) => {
    const before = EngineFixtures.task({ stage, branchMoved: true });

    expect(stageResult(before, result).branchMoved).toBe(true);
  });

  it.each([
    ['auto', undefined, false],
    ['human', false, true],
    ['if-needed', undefined, true],
    ['if-needed', true, true],
    ['if-needed', false, false],
  ] as const)('waitsAtGate(%s, %s) is %s', (gate, needsHuman, expected) => {
    expect(waitsAtGate(gate, needsHuman)).toBe(expected);
  });

  it('a fail that sends the task back counts one cycle', () => {
    const after = stageResult(EngineFixtures.task({ stage: 'pr', cycles: 1 }), FAIL);

    expect(after).toMatchObject({ stage: 'build', status: 'ready', cycles: 2 });
  });

  it('a fail at maxCycles blocks although its own stage has loops left', () => {
    const after = stageResult(EngineFixtures.task({ stage: 'pr', cycles: 2 }), FAIL);

    expect(after).toMatchObject({ stage: 'pr', status: 'blocked', cycles: 2 });
    expect(after.note).toBe(`${FAIL.reason} (already sent back 2 times, the maxCycles limit)`);
    expect(after.lastFailure?.context).toBe(FAIL.failureContext);
  });

  it('a conflict sends the task back at maxCycles without counting a cycle', () => {
    const after = stageResult(EngineFixtures.task({ stage: 'pr', cycles: 2 }), CONFLICT);

    expect(after).toMatchObject({ stage: 'build', status: 'ready', cycles: 2 });
  });

  it('a pass keeps the cycles', () => {
    const after = stageResult(EngineFixtures.task({ stage: 'build', cycles: 2 }), { kind: 'pass' });

    expect(after).toMatchObject({ stage: 'review', cycles: 2 });
  });

  it.each([
    { status: 'blocked', cycles: 0 },
    { status: 'paused', cycles: 2 },
    { status: 'failed', cycles: 2 },
  ] as const)('resuming a $status task leaves $cycles of 2 cycles counted', ({ status, cycles }) => {
    const task = EngineFixtures.task({ stage: 'pr', status, cycles: 2 });

    expect(inbox(task, { type: 'resume', at: AT }).task.cycles).toBe(cycles);
    expect(inbox(task, { type: 'resume', from: 'build', at: AT }).task.cycles).toBe(cycles);
  });

  it('notes the reason and count when blocked beyond maxLoops', () => {
    const before = EngineFixtures.task({ stage: 'review', loops: { review: 2 } });

    const after = stageResult(before, { kind: 'fail', reason: 'verdict FAIL', failureContext: 'x' });

    expect(after.note).toContain('verdict FAIL');
    expect(after.note).toContain('3');
  });

  it('skipped advances past a human gate and keeps pendingFeedback, note and loops', () => {
    const task = EngineFixtures.task({
      stage: 'review',
      pendingFeedback: 'use v2',
      note: 'held',
      loops: { review: 1 },
    });

    const next = stageResult(task, { kind: 'skipped' });

    expect(next).toMatchObject({
      stage: 'pr',
      status: 'ready',
      pendingFeedback: 'use v2',
      note: 'held',
      loops: { review: 1 },
    });

    expect(next.updatedAt).toBe(FIXTURE_NOW);
  });

  it('skipped at the last stage finishes the task', () => {
    expect(stageResult(EngineFixtures.task({ stage: 'cleanup' }), { kind: 'skipped' }).status).toBe('done');
  });

  it('does not mutate the input task', () => {
    const before = EngineFixtures.task({ stage: 'review', loops: { review: 1 } });
    const snapshot = structuredClone(before);

    stageResult(before, { kind: 'fail', reason: 'r', failureContext: 'c' });

    expect(before).toEqual(snapshot);
  });

  it('throws a FactoryError for a stage not in the workflow', () => {
    const before = EngineFixtures.task({ stage: 'ghost' });

    expect(() => stageResult(before, { kind: 'pass' })).toThrow(FactoryError);
  });
});

describe('applyStageResult blocked', () => {
  const result: StageResult = {
    kind: 'blocked',
    reason: 'git push failed: error: failed to push some refs',
    failureContext: 'output tail',
  };

  const before = EngineFixtures.task({
    stage: 'pr',
    loops: { pr: 1 },
    conflictLoops: { pr: 1 },
    cycles: 1,
    pendingFeedback: 'fix it',
    conflictFix: { stage: 'pr', skips: ['review'] },
  });

  it('blocked ignores onFail', () => {
    const after = stageResult(before, result);

    expect(after).toEqual({
      ...before,
      status: 'blocked',
      note: 'git push failed: error: failed to push some refs; fix it, then fac resume T-001',
      lastFailure: { stage: 'pr', reason: result.reason, context: 'output tail' },
      updatedAt: FIXTURE_NOW,
    });
  });

  it('resume clears a git failure note', () => {
    const after = inbox(stageResult(before, result), { type: 'resume', at: AT }).task;

    expect(after).toMatchObject({ stage: 'pr', status: 'ready' });
    expect(after.note).toBeUndefined();
  });
});

describe('a limit', () => {
  const limited = EngineFixtures.workflow({
    limits: { task: { maxCostUsd: 5 } },
    stages: [
      { name: 'plan', description: 'Plan', persona: 'planner' },
      { name: 'build', description: 'Build', persona: 'builder', escalate: [{ after: 1, model: 'opus' }] },
      { name: 'review', description: 'Review', persona: 'reviewer', onFail: 'build' },
    ],
  });

  const spent = [EngineFixtures.run({ stage: 'build', startedAt: FIXTURE_CREATED_AT, costUsd: 6 })];

  it.each(['build', 'review'])('blocks the task at %s and changes nothing but the note', stage => {
    const task = EngineFixtures.task({ stage, pendingFeedback: 'less salt', repliedStage: stage, cycles: 1 });
    const result: StageResult = { kind: 'limit', note: `${stage} reached the run limit` };

    const after = applyStageResult({ task, workflow: limited, result, now: FIXTURE_NOW });

    expect(after).toEqual({ ...task, status: 'blocked', note: result.note, updatedAt: FIXTURE_NOW });
  });

  it.each([undefined, 'plan'])('counts from the cost so far after a resume from %s', from => {
    const task = EngineFixtures.task({ stage: 'build', status: 'blocked', runs: spent });
    const event: InboxEvent = { type: 'resume', at: AT, ...(from === undefined ? {} : { from }) };

    const after = applyInboxEvent({ task, workflow: limited, event, now: FIXTURE_NOW }).task;

    expect(after).toMatchObject({ status: 'ready', costLimitBaseUsd: 6 });
  });
});

describe('applyStageResult lastFailure', () => {
  const failure = { kind: 'fail', reason: 'verdict FAIL', failureContext: 'fix the bug' } as const;

  it.each([
    { name: 'fail without onFail', task: { stage: 'plan' } },
    { name: 'fail that loops back', task: { stage: 'review' } },
    { name: 'fail beyond maxLoops', task: { stage: 'review', loops: { review: 2 } } },
  ])('$name records the failure', ({ task }) => {
    const after = stageResult(EngineFixtures.task(task), failure);

    expect(after.lastFailure).toEqual({ stage: task.stage, reason: 'verdict FAIL', context: 'fix the bug' });
  });

  it.each([
    { name: 'conflict that loops back', task: { stage: 'pr' } },
    { name: 'conflict beyond conflictLoops', task: { stage: 'pr', conflictLoops: { pr: 2 } } },
  ])('$name records the failure', ({ task }) => {
    const after = stageResult(EngineFixtures.task(task), CONFLICT);

    expect(after.lastFailure).toEqual({ stage: 'pr', reason: CONFLICT.reason, context: CONFLICT.failureContext });
  });

  it('a pass of the failed stage clears it', () => {
    const before = EngineFixtures.task({
      stage: 'review',
      lastFailure: { stage: 'review', reason: 'r', context: 'c' },
    });

    const after = stageResult(before, { kind: 'pass' });

    expect(after.lastFailure).toBeUndefined();
  });

  it('a pass of another stage keeps it', () => {
    const lastFailure = { stage: 'review', reason: 'r', context: 'c' };
    const before = EngineFixtures.task({ stage: 'build', lastFailure });

    const after = stageResult(before, { kind: 'pass' });

    expect(after.lastFailure).toEqual(lastFailure);
  });
});

function messageChatCases(): InboxCase[] {
  return (['ready', 'awaiting_gate', 'paused', 'blocked', 'failed', 'done'] as const).map(status => ({
    name: `message while ${status} chats without changing state`,
    task: { stage: 'build', status },
    event: { type: 'message', text: 'how is it going?', at: AT },
    expected: { stage: 'build', status, updatedAt: FIXTURE_CREATED_AT },
    effect: { kind: 'chat', text: 'how is it going?' },
  }));
}

function haltCases(): InboxCase[] {
  const kinds = [
    { type: 'pause', note: 'paused by user' },
    { type: 'stop', note: 'stopped by user' },
  ] as const;

  const applied = (['ready', 'running'] as const).flatMap(status =>
    kinds.map(({ type, note }) => ({
      name: `${type} while ${status} pauses`,
      task: { stage: 'build', status },
      event: { type, at: AT },
      expected: { stage: 'build', status: 'paused' as const, note, updatedAt: FIXTURE_NOW },
      effect: NONE,
    }))
  );

  const ignoredCases = (['awaiting_gate', 'paused', 'blocked', 'failed', 'done'] as const).flatMap(status =>
    kinds.map(({ type }) => ({
      name: `${type} while ${status} is ignored`,
      task: { stage: 'build', status },
      event: { type, at: AT },
      expected: { status, updatedAt: FIXTURE_CREATED_AT },
      effect: NONE,
    }))
  );

  const recorded: InboxCase[] = [
    {
      name: 'pause records its source',
      task: { stage: 'build', status: 'running' },
      event: { type: 'pause', at: AT, source: 'tui' },
      expected: { status: 'paused', note: 'paused by tui', updatedAt: FIXTURE_NOW },
      effect: NONE,
    },
    {
      name: 'pause records its source and reason',
      task: { stage: 'build', status: 'ready' },
      event: { type: 'pause', at: AT, source: 'skill', reason: 'waits for T-011' },
      expected: { status: 'paused', note: 'paused by skill: waits for T-011', updatedAt: FIXTURE_NOW },
      effect: NONE,
    },
  ];

  return [...applied, ...ignoredCases, ...recorded];
}

function resumeCases(): InboxCase[] {
  const applied = (['paused', 'blocked', 'failed'] as const).map(status => ({
    name: `resume while ${status} readies and resets loops and conflict loops for the stage`,
    task: {
      stage: 'review',
      status,
      note: 'why',
      loops: { review: 3, build: 1 },
      conflictLoops: { review: 3, build: 1 },
    },
    event: { type: 'resume' as const, at: AT },
    expected: {
      stage: 'review',
      status: 'ready' as const,
      loops: { review: 0, build: 1 },
      conflictLoops: { review: 0, build: 1 },
      updatedAt: FIXTURE_NOW,
    },
    effect: NONE,
    absent: ['note' as const],
  }));

  const ignoredCases = (['ready', 'running', 'awaiting_gate', 'done'] as const).map(status => ({
    name: `resume while ${status} is ignored`,
    task: { stage: 'review', status, loops: { review: 1 } },
    event: { type: 'resume' as const, at: AT },
    expected: { status, loops: { review: 1 }, updatedAt: FIXTURE_CREATED_AT },
    effect: NONE,
  }));

  return [...applied, ...ignoredCases];
}

function resumeFromCases(): InboxCase[] {
  const resumeFrom = (from: string): InboxEvent => ({ type: 'resume', from, at: AT });

  const invalid = [
    { name: 'an unknown stage', from: 'nope' },
    { name: 'a stage after the current one', from: 'cleanup' },
  ].map(({ name, from }) => ({
    name: `resume from ${name} is ignored`,
    task: { stage: 'pr', status: 'blocked' as const, note: 'why', loops: { pr: 2 } },
    event: resumeFrom(from),
    expected: { stage: 'pr', status: 'blocked' as const, note: 'why', loops: { pr: 2 }, updatedAt: FIXTURE_CREATED_AT },
    effect: NONE,
  }));

  const wrongStatus = (['ready', 'running', 'awaiting_gate', 'done'] as const).map(status => ({
    name: `resume from build while ${status} is ignored`,
    task: { stage: 'pr', status, loops: { pr: 1 } },
    event: resumeFrom('build'),
    expected: { stage: 'pr', status, loops: { pr: 1 }, updatedAt: FIXTURE_CREATED_AT },
    effect: NONE,
  }));

  return [...invalid, ...wrongStatus];
}

describe('applyInboxEvent resume --from', () => {
  const lastFailure = { stage: 'pr', reason: 'command exited with code 1', context: 'rebase conflict: shared.txt' };

  const blockedAtPr = (overrides: Partial<TaskState> = {}): TaskState =>
    EngineFixtures.task({
      stage: 'pr',
      status: 'blocked',
      note: 'command exited with code 1 (failed 2 times)',
      loops: { plan: 1, build: 1, review: 1, pr: 2 },
      lastFailure,
      ...overrides,
    });

  it('resume from build moves a blocked pr task back', () => {
    const after = inbox(blockedAtPr(), { type: 'resume', from: 'build', at: AT });

    expect(after.effect).toEqual(NONE);

    expect(after.task).toMatchObject({
      stage: 'build',
      status: 'ready',
      loops: { plan: 1, build: 0, review: 0, pr: 0 },
      updatedAt: FIXTURE_NOW,
    });

    expect(after.task.note).toBeUndefined();
    expect(after.task.lastFailure).toBeUndefined();

    expect(after.task.pendingFeedback).toBe(
      'The "pr" stage failed: command exited with code 1\n\nrebase conflict: shared.txt'
    );
  });

  it('resume from the current stage resets its loop counter and delivers the failure', () => {
    const after = inbox(blockedAtPr(), { type: 'resume', from: 'pr', at: AT }).task;

    expect(after).toMatchObject({ stage: 'pr', status: 'ready', loops: { build: 1, review: 1, pr: 0 } });
    expect(after.pendingFeedback).toContain('rebase conflict: shared.txt');
  });

  it('resume from build resets the conflict counters of the stages it re-enters', () => {
    const before = blockedAtPr({ conflictLoops: { plan: 1, build: 1, pr: 6 } });

    const after = inbox(before, { type: 'resume', from: 'build', at: AT }).task;

    expect(after.conflictLoops).toEqual({ plan: 1, build: 0, review: 0, pr: 0 });
  });

  it('a failed task with no lastFailure resumes without feedback and drops stale feedback', () => {
    const before = blockedAtPr({ status: 'failed', lastFailure: undefined, pendingFeedback: 'stale' });

    const after = inbox(before, { type: 'resume', from: 'build', at: AT }).task;

    expect(after).toMatchObject({ stage: 'build', status: 'ready' });
    expect(after.pendingFeedback).toBeUndefined();
  });

  it('ignores a lastFailure recorded for another stage', () => {
    const before = blockedAtPr({ lastFailure: { stage: 'review', reason: 'r', context: 'old review' } });

    const after = inbox(before, { type: 'resume', from: 'build', at: AT }).task;

    expect(after.pendingFeedback).toBeUndefined();
  });

  it('ignores a stage the task size skips', () => {
    const sized = EngineFixtures.workflow({
      stages: [
        { name: 'build', description: 'Build', persona: 'builder' },
        { name: 'review', description: 'Review', persona: 'reviewer', sizes: ['large'] },
        { name: 'pr', description: 'Open PR', run: 'true' },
      ],
    });

    const before = blockedAtPr({ size: { value: 'small', source: 'given' } });

    const after = applyInboxEvent({
      task: before,
      workflow: sized,
      event: { type: 'resume', from: 'review', at: AT },
      now: FIXTURE_NOW,
    });

    expect(after.task).toBe(before);
  });
});

describe('applyInboxEvent resume with text', () => {
  const stopped: Partial<TaskState> = { stage: 'pr', status: 'blocked', pendingFeedback: 'the report' };

  it('holds the text for the next agent run and keeps the pending feedback', () => {
    const after = inbox(EngineFixtures.task(stopped), { type: 'resume', text: 'Use Redis.', at: AT }).task;

    expect(after).toMatchObject({ status: 'ready', pendingFeedback: 'the report', heldFeedback: 'Use Redis.' });
  });

  it('holds the text of a resume from an earlier stage', () => {
    const event: InboxEvent = { type: 'resume', from: 'build', text: 'Use Redis.', at: AT };

    expect(inbox(EngineFixtures.task(stopped), event).task).toMatchObject({
      stage: 'build',
      status: 'ready',
      heldFeedback: 'Use Redis.',
    });
  });

  it('adds the text to the text held before', () => {
    const before = EngineFixtures.task({ ...stopped, heldFeedback: 'Use Redis.' });

    expect(inbox(before, { type: 'resume', text: 'And a TTL.', at: AT }).task.heldFeedback).toBe(
      'Use Redis.\n\nAnd a TTL.'
    );

    expect(inbox(before, { type: 'resume', at: AT }).task.heldFeedback).toBe('Use Redis.');
  });

  it('keeps the text when the task can no longer resume', () => {
    const after = inbox(EngineFixtures.task({ status: 'ready' }), { type: 'resume', text: 'Use Redis.', at: AT }).task;

    expect(after).toMatchObject({ status: 'ready', heldFeedback: 'Use Redis.', updatedAt: FIXTURE_CREATED_AT });
  });

  it.each<{ status: TaskState['status']; event: InboxEvent }>([
    { status: 'paused', event: { type: 'cancel', source: 'cli', at: AT } },
    { status: 'awaiting_gate', event: { type: 'split', stage: 'review', tasks: ['T-002'], at: AT } },
    { status: 'paused', event: { type: 'done', source: 'cli', reason: 'Not needed.', at: AT } },
  ])('drops the text on $event.type', ({ status, event }) => {
    const before = EngineFixtures.task({ stage: 'review', status, heldFeedback: 'Use Redis.' });

    expect(inbox(before, event).task.heldFeedback).toBeUndefined();
  });
});

function cancelCases(): InboxCase[] {
  const applied = (['ready', 'running', 'awaiting_gate', 'paused', 'blocked', 'failed'] as const).map(status => ({
    name: `cancel while ${status} cancels and drops pending feedback`,
    task: { stage: 'build', status, note: 'why', pendingFeedback: 'fix it' },
    event: { type: 'cancel' as const, at: AT, source: 'cli' as const },
    expected: { stage: 'build', status: 'cancelled' as const, note: 'cancelled by cli', updatedAt: FIXTURE_NOW },
    effect: NONE,
    absent: ['pendingFeedback' as const],
  }));

  const ignoredCases = (['done', 'cancelled', 'split'] as const).map(status => ({
    name: `cancel while ${status} is ignored`,
    task: { stage: 'build', status },
    event: { type: 'cancel' as const, at: AT, source: 'tui' as const },
    expected: { status, updatedAt: FIXTURE_CREATED_AT },
    effect: NONE,
  }));

  const recorded: InboxCase = {
    name: 'cancel records its source and reason',
    task: { stage: 'build', status: 'ready' },
    event: { type: 'cancel', at: AT, source: 'skill', reason: 'dup of T-010' },
    expected: { status: 'cancelled', note: 'cancelled by skill: dup of T-010', updatedAt: FIXTURE_NOW },
    effect: NONE,
  };

  const heldByFac: InboxCase = {
    name: 'cancel at a gate drops the markers that show its note',
    task: { stage: 'build', status: 'awaiting_gate', gateHeldByFac: true, beforeGateFailed: true },
    event: { type: 'cancel', at: AT, source: 'cli' },
    expected: { status: 'cancelled', updatedAt: FIXTURE_NOW },
    effect: NONE,
    absent: ['gateHeldByFac', 'beforeGateFailed'],
  };

  return [...applied, ...ignoredCases, recorded, heldByFac];
}

describe('applyInboxEvent', () => {
  const cases: InboxCase[] = [
    {
      name: 'approve at the matching gate advances',
      task: { stage: 'review', status: 'awaiting_gate', note: 'waiting' },
      event: { type: 'approve', stage: 'review', at: AT },
      expected: { stage: 'pr', status: 'ready', updatedAt: FIXTURE_NOW },
      effect: NONE,
      absent: ['note', 'pendingFeedback'],
    },
    {
      name: 'approve keeps a message held at the gate',
      task: { stage: 'review', status: 'awaiting_gate', note: 'waiting', pendingFeedback: 'use v2' },
      event: { type: 'approve', stage: 'review', at: AT },
      expected: { stage: 'pr', status: 'ready', pendingFeedback: 'use v2', updatedAt: FIXTURE_NOW },
      effect: NONE,
      absent: ['note'],
    },
    {
      name: 'approve at the last stage gate is done',
      task: { stage: 'cleanup', status: 'awaiting_gate' },
      event: { type: 'approve', stage: 'cleanup', at: AT },
      expected: { stage: 'cleanup', status: 'done', updatedAt: FIXTURE_NOW },
      effect: NONE,
    },
    {
      name: 'stale approve for an earlier stage is ignored',
      task: { stage: 'review', status: 'awaiting_gate' },
      event: { type: 'approve', stage: 'synth', at: AT },
      expected: { stage: 'review', status: 'awaiting_gate', updatedAt: FIXTURE_CREATED_AT },
      effect: NONE,
    },
    {
      name: 'approve when not at a gate is ignored',
      task: { stage: 'review', status: 'ready' },
      event: { type: 'approve', stage: 'review', at: AT },
      expected: { stage: 'review', status: 'ready', updatedAt: FIXTURE_CREATED_AT },
      effect: NONE,
    },
    {
      name: 'reply at the matching gate revises',
      task: { stage: 'synth', status: 'awaiting_gate', note: 'waiting' },
      event: { type: 'reply', stage: 'synth', text: 'use postgres', at: AT },
      expected: {
        stage: 'synth',
        status: 'ready',
        pendingFeedback: 'use postgres',
        updatedAt: FIXTURE_NOW,
      },
      effect: { kind: 'revise' },
      absent: ['note'],
    },
    {
      name: 'reply joins a message held at the gate',
      task: { stage: 'synth', status: 'awaiting_gate', pendingFeedback: 'A' },
      event: { type: 'reply', stage: 'synth', text: 'B', at: AT },
      expected: { status: 'ready', pendingFeedback: 'A\n\nB' },
      effect: { kind: 'revise' },
    },
    {
      name: 'reply for another stage is ignored',
      task: { stage: 'review', status: 'awaiting_gate' },
      event: { type: 'reply', stage: 'synth', text: 'late', at: AT },
      expected: { stage: 'review', status: 'awaiting_gate', updatedAt: FIXTURE_CREATED_AT },
      effect: NONE,
    },
    {
      name: 'reply when not at a gate is ignored',
      task: { stage: 'synth', status: 'paused' },
      event: { type: 'reply', stage: 'synth', text: 'late', at: AT },
      expected: { stage: 'synth', status: 'paused', updatedAt: FIXTURE_CREATED_AT },
      effect: NONE,
    },
    ...messageChatCases(),
    ...haltCases(),
    ...resumeCases(),
    ...resumeFromCases(),
    {
      name: 'split at the matching gate ends the task and names its parts',
      task: {
        stage: 'review',
        status: 'awaiting_gate',
        note: 'waiting',
        pendingFeedback: 'fix it',
        gateHeldByFac: true,
        beforeGateFailed: true,
      },
      event: { type: 'split', stage: 'review', tasks: ['T-070', 'T-071'], at: AT, source: 'cli' },
      expected: { stage: 'review', status: 'split', note: 'split into T-070, T-071', updatedAt: FIXTURE_NOW },
      effect: NONE,
      absent: ['gateHeldByFac', 'beforeGateFailed', 'pendingFeedback'],
    },
    {
      name: 'split for another stage is ignored',
      task: { stage: 'review', status: 'awaiting_gate' },
      event: { type: 'split', stage: 'synth', tasks: ['T-070'], at: AT },
      expected: { stage: 'review', status: 'awaiting_gate', updatedAt: FIXTURE_CREATED_AT },
      effect: NONE,
    },
    {
      name: 'split away from a gate is ignored',
      task: { stage: 'review', status: 'running' },
      event: { type: 'split', stage: 'review', tasks: ['T-070'], at: AT },
      expected: { stage: 'review', status: 'running', updatedAt: FIXTURE_CREATED_AT },
      effect: NONE,
    },
    ...cancelCases(),
  ];

  it.each(cases)('$name', ({ task, event, expected, effect, absent = [] }) => {
    const before = EngineFixtures.task(task);

    const after = inbox(before, event);

    expect(after.task).toMatchObject(expected);
    expect(after.effect).toEqual(effect);

    for (const key of absent) {
      expect(after.task[key]).toBeUndefined();
    }
  });

  it.each(TaskStatusSchema.options)('rename while %s sets the title and nothing else', status => {
    const before = EngineFixtures.task({ stage: 'build', status, note: 'why', pendingFeedback: 'fix it' });

    const after = inbox(before, { type: 'rename', title: 'New title', at: AT });

    expect(after.task).toEqual({ ...before, title: 'New title', updatedAt: FIXTURE_NOW });
    expect(after.effect).toEqual(NONE);
  });

  it('returns the same task object for ignored events', () => {
    const before = EngineFixtures.task({ stage: 'review', status: 'ready' });

    const after = inbox(before, { type: 'approve', stage: 'review', at: AT });

    expect(after.task).toBe(before);
  });

  it('a doubled approve advances only one gate', () => {
    const gated = EngineFixtures.task({ stage: 'synth', status: 'awaiting_gate' });
    const approveSynth: InboxEvent = { type: 'approve', stage: 'synth', at: AT };

    const first = inbox(gated, approveSynth).task;
    const second = inbox(first, approveSynth).task;

    expect(first).toMatchObject({ stage: 'build', status: 'ready' });
    expect(second).toBe(first);
  });

  it('a stale approve cannot pass a later gate the task reached in between', () => {
    const atSynth = EngineFixtures.task({ stage: 'synth', status: 'awaiting_gate' });
    const approveSynth: InboxEvent = { type: 'approve', stage: 'synth', at: AT };
    const approved = inbox(atSynth, approveSynth).task;
    const atReview: TaskState = { ...approved, stage: 'review', status: 'awaiting_gate' };

    const after = inbox(atReview, approveSynth);

    expect(after.task).toBe(atReview);
    expect(after.effect).toEqual(NONE);
  });
});
