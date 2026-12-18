import { describe, expect, it } from 'vitest';

import type { InboxEvent, TaskState } from '../../tasks/task-state.js';
import type { InboxEffect } from '../engine-contracts.js';

import { EngineFixtures, FIXTURE_NOW } from '../../testing/engine-fixtures.js';
import { applyInboxEvent, applyStageResult } from './transitions.js';

const AT = '2026-01-01T12:00:00.000Z';

const workflow = EngineFixtures.workflow({
  stages: [
    { name: 'build', description: 'Build', persona: 'builder' },
    { name: 'pr', description: 'Open PR', run: 'true', onFail: 'build' },
    { name: 'merge', description: 'Merge', run: 'true', onFail: 'build', enforcesPathRules: true },
    { name: 'deploy', description: 'Deploy', run: 'true', enforcesPathRules: true },
    { name: 'cleanup', description: 'Clean up', action: 'cleanup' },
  ],
});

/** Holds for each file with the id `<file>@1`. */
function hold(task: TaskState, ...files: string[]): TaskState {
  const contents = Object.fromEntries(files.map(file => [file, `${file}@1`]));

  return applyStageResult({ task, workflow, result: { kind: 'path-hold', files, contents }, now: FIXTURE_NOW });
}

function after(task: TaskState, event: InboxEvent): { task: TaskState; effect: InboxEffect } {
  return applyInboxEvent({ task, workflow, event, now: FIXTURE_NOW });
}

/** A task that came back to merge after earlier trouble. */
function merging(overrides: Partial<TaskState> = {}): TaskState {
  return EngineFixtures.task({
    stage: 'merge',
    loops: { pr: 1, merge: 1 },
    conflictLoops: { pr: 2, merge: 1 },
    cycles: 1,
    lastFailure: { stage: 'merge', reason: 'check failed', context: 'lib.txt is missing' },
    ...overrides,
  });
}

describe('a path hold', () => {
  it('waits at the gate of the stage that did not run and leaves the counters alone', () => {
    const task = merging({ pendingFeedback: 'mind the index' });

    expect(hold(task, 'a.sql', 'b.sql')).toEqual({
      ...task,
      status: 'awaiting_gate',
      gateHeldByFac: true,
      pathHold: { files: ['a.sql', 'b.sql'], contents: { 'a.sql': 'a.sql@1', 'b.sql': 'b.sql@1' } },
      note: 'Changes files that need a human: a.sql, b.sql. Approve to go on with "merge", or reply to send it back to "build"',
      updatedAt: FIXTURE_NOW,
    });
  });

  it('offers no reply at a stage without onFail', () => {
    expect(hold(EngineFixtures.task({ stage: 'deploy' }), 'a.sql').note).toBe(
      'Changes files that need a human: a.sql. Approve to go on with "deploy"'
    );
  });

  it('is not held for a talk in brainstorm mode', () => {
    expect(hold(merging({ brainstorm: {} }), 'a.sql')).toMatchObject({ status: 'awaiting_gate', brainstorm: {} });
  });
});

describe('approving a path hold', () => {
  const APPROVE: InboxEvent = { type: 'approve', stage: 'merge', at: AT };

  it('lets the same stage run and records the content of the files', () => {
    const task = merging({ pendingFeedback: 'mind the index' });

    expect(after(hold(task, 'a.sql'), APPROVE)).toEqual({
      task: { ...task, status: 'ready', approvedFiles: { 'a.sql': 'a.sql@1' }, updatedAt: FIXTURE_NOW },
      effect: { kind: 'none' },
    });
  });

  it('adds to the files approved before and replaces the content of a file approved again', () => {
    const held = hold(merging({ approvedFiles: { 'a.sql': 'a.sql@0', 'b.sql': 'b.sql@0' } }), 'a.sql', 'c.sql');

    expect(after(held, APPROVE).task.approvedFiles).toEqual({
      'a.sql': 'a.sql@1',
      'b.sql': 'b.sql@0',
      'c.sql': 'c.sql@1',
    });
  });

  it('drops the names approved before contents were recorded', () => {
    const held = hold(merging({ approvedPaths: ['b.sql'] }), 'a.sql');

    expect(after(held, APPROVE).task).not.toHaveProperty('approvedPaths');
  });

  it('approves nothing for a hold written before contents were recorded', () => {
    const held: TaskState = { ...hold(merging(), 'a.sql'), pathHold: { files: ['a.sql'] } };

    expect(after(held, APPROVE).task).toMatchObject({ status: 'ready', approvedFiles: {} });
  });

  it('ignores a second approve', () => {
    const approved = after(hold(merging(), 'a.sql'), APPROVE).task;

    expect(after(approved, APPROVE)).toEqual({ task: approved, effect: { kind: 'none' } });
  });
});

describe('replying to a path hold', () => {
  it('sends the task back to onFail with the text and fresh loops', () => {
    const task = merging({
      lowEffortFixes: { merge: 'active' },
      conflictFix: { stage: 'merge', skips: ['pr'] },
    });

    const { task: replied, effect } = after(hold(task, 'a.sql'), {
      type: 'reply',
      stage: 'merge',
      text: 'Drop the migration.',
      at: AT,
    });

    const { conflictFix: _fix, lastFailure: _failure, ...rest } = task;

    expect(effect).toEqual({ kind: 'none' });

    expect(replied).toEqual({
      ...rest,
      stage: 'build',
      status: 'ready',
      pendingFeedback: 'Drop the migration.',
      loops: { build: 0, pr: 0, merge: 0 },
      conflictLoops: { build: 0, pr: 0, merge: 0 },
      lowEffortFixes: { merge: 'spent' },
      updatedAt: FIXTURE_NOW,
    });
  });

  it('keeps messages that no agent has read yet, before the text', () => {
    const held = hold(merging({ pendingFeedback: 'Mind the index.' }), 'a.sql');

    const { task } = after(held, { type: 'reply', stage: 'merge', text: 'Drop it.', at: AT });

    expect(task.pendingFeedback).toBe('Mind the index.\n\nDrop it.');
  });

  it('is ignored at a stage without onFail', () => {
    const held = hold(EngineFixtures.task({ stage: 'deploy' }), 'a.sql');

    expect(after(held, { type: 'reply', stage: 'deploy', text: 'No.', at: AT })).toEqual({
      task: held,
      effect: { kind: 'none' },
    });
  });
});

describe('ending a task at a path hold', () => {
  it.each<InboxEvent>([
    { type: 'cancel', source: 'cli', at: AT },
    { type: 'done', source: 'cli', reason: 'not needed', at: AT },
  ])('drops the hold on $type', event => {
    const { task } = after(hold(merging(), 'a.sql'), event);

    expect(task.status).not.toBe('awaiting_gate');
    expect(task).not.toHaveProperty('pathHold');
    expect(task).not.toHaveProperty('gateHeldByFac');
  });
});
