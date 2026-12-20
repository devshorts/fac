import { describe, expect, it } from 'vitest';

import type { Brainstorm, TaskState } from '../tasks/task-state.js';

import { EngineFixtures } from '../testing/engine-fixtures.js';
import { agentRun } from '../testing/fake-factory-app.js';
import { brainstormIsOn, brainstormMessage, brainstormNote } from './brainstorm-text.js';

const STARTED = { stage: 'cook', startedAt: '2026-01-01T00:00:00.000Z' };
const SESSION_RUN = { ...agentRun('r1', { ...STARTED, persona: 'chef' }), sessionId: 'session-1' };

function started(patch: Partial<TaskState>): TaskState {
  return EngineFixtures.task({ stage: 'cook', runs: [SESSION_RUN], ...patch });
}

function held(next: NonNullable<Brainstorm['held']>['next'], patch: Partial<TaskState> = {}): TaskState {
  return started({ status: 'brainstorming', brainstorm: { held: { next, talked: false } }, ...patch });
}

describe('brainstormIsOn', () => {
  it.each<{ name: string; task: TaskState; on: boolean }>([
    { name: 'off', task: started({ status: 'running' }), on: false },
    { name: 'pending', task: started({ status: 'running', brainstorm: {} }), on: true },
    { name: 'held', task: held('gate'), on: true },
    { name: 'held before the engine records the mode', task: started({ status: 'brainstorming' }), on: true },
  ])('is $on for a task that is $name', ({ task, on }) => {
    expect(brainstormIsOn(task)).toBe(on);
  });
});

describe('brainstormMessage', () => {
  it.each<{ name: string; task: TaskState; text: string }>([
    {
      name: 'a queued task',
      task: EngineFixtures.task({ status: 'ready', runs: [], queueRank: 'a0' }),
      text: "Brainstorm mode on for T-001. It runs up to the workflow's brainstorm stop, then holds for a talk.",
    },
    {
      name: 'a running task',
      task: started({ status: 'running' }),
      text: 'Brainstorm mode on for T-001. It holds for a talk after the current turn.',
    },
    {
      name: 'a task at a gate',
      task: started({ status: 'awaiting_gate' }),
      text: 'Brainstorm mode on for T-001. Its gate closes until you end the brainstorm.',
    },
    {
      name: 'a task between two runs',
      task: started({ status: 'ready' }),
      text: 'Brainstorm mode on for T-001. It holds before its next run.',
    },
    {
      name: 'a task that waits for others',
      task: started({ status: 'awaiting_tasks' }),
      text: 'Brainstorm mode on for T-001. It holds before its next run.',
    },
    {
      name: 'a blocked task',
      task: started({ status: 'blocked' }),
      text: 'Brainstorm mode on for T-001. It stays blocked; once resumed, it holds for a talk after its next run.',
    },
    { name: 'a held task', task: held('gate'), text: 'T-001 is already in brainstorm mode.' },
  ])('confirms turning it on for $name', ({ task, text }) => {
    expect(brainstormMessage(task, true)).toBe(text);
  });

  it.each<{ name: string; task: TaskState; text: string }>([
    {
      name: 'a task that is not held',
      task: started({ status: 'running', brainstorm: {} }),
      text: 'Brainstorm mode off for T-001. It no longer holds for a talk.',
    },
    {
      name: 'a held task after a talk',
      task: held('gate', { brainstorm: { held: { next: 'gate', talked: true } } }),
      text: 'Ended the brainstorm of T-001. Its stage runs once more to take in what you agreed.',
    },
    {
      name: 'a task held at its gate',
      task: held('gate'),
      text: 'Ended the brainstorm of T-001. Its gate is open again.',
    },
    {
      name: 'a task held after its stage',
      task: held('advance'),
      text: 'Ended the brainstorm of T-001. It goes on to the next stage.',
    },
    {
      name: 'a task held before a run',
      task: held('run'),
      text: 'Ended the brainstorm of T-001. It goes on with its current stage.',
    },
  ])('confirms turning it off for $name', ({ task, text }) => {
    expect(brainstormMessage(task, false)).toBe(text);
  });
});

describe('brainstormNote', () => {
  it('says how to talk and how to go on', () => {
    expect(brainstormNote(held('gate'))).toBe(
      'Held for a talk with its agent. Talk with `fac say T-001 "<message>"`; go on with `fac brainstorm T-001 --off`.'
    );
  });

  it('appends a failed delivery', () => {
    const task = held('gate', {
      brainstorm: { held: { next: 'gate', talked: true, deliveryFailure: 'the saved session no longer exists' } },
    });

    expect(brainstormNote(task)).toBe(
      'Held for a talk with its agent. Talk with `fac say T-001 "<message>"`; go on with `fac brainstorm T-001 --off`.' +
        ' The last message did not reach its agent: the saved session no longer exists.'
    );
  });

  it('says that nobody can answer at a stage without a session', () => {
    expect(brainstormNote(held('run', { runs: [] }))).toBe(
      'Held at cook, where no agent has a session to talk to. Go on with `fac brainstorm T-001 --off`.'
    );
  });

  it('is undefined for a task that is not held', () => {
    expect(brainstormNote(started({ status: 'running', brainstorm: {} }))).toBeUndefined();
  });
});
