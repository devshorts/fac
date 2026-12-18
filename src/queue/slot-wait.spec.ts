import { describe, expect, it } from 'vitest';

import type { InboxEvent, TaskState } from '../tasks/task-state.js';

import { EngineFixtures } from '../testing/engine-fixtures.js';
import { waitsForSlot } from './slot-wait.js';

const AT = '2026-01-01T00:00:00.000Z';
const RUNS = [EngineFixtures.run({ stage: 'plan', startedAt: AT })];
const APPROVE: InboxEvent = { type: 'approve', stage: 'plan', at: AT };
const REPLY: InboxEvent = { type: 'reply', stage: 'plan', text: 'Use Redis.', at: AT };
const RESUME: InboxEvent = { type: 'resume', at: AT };
const CANCEL: InboxEvent = { type: 'cancel', source: 'cli', at: AT };
const MESSAGE: InboxEvent = { type: 'message', text: 'Why?', at: AT };

describe('waitsForSlot', () => {
  it.each<{ name: string; task: Partial<TaskState>; unread: InboxEvent[]; expected: boolean }>([
    { name: 'an approved gate', task: { status: 'awaiting_gate' }, unread: [APPROVE], expected: true },
    { name: 'a reply at a gate', task: { status: 'awaiting_gate' }, unread: [MESSAGE, REPLY], expected: true },
    { name: 'a gate nobody answered', task: { status: 'awaiting_gate' }, unread: [], expected: false },
    { name: 'a message at a gate', task: { status: 'awaiting_gate' }, unread: [MESSAGE], expected: false },
    { name: 'a resume at a gate', task: { status: 'awaiting_gate' }, unread: [RESUME], expected: false },
    {
      name: 'an approval of an earlier gate',
      task: { status: 'awaiting_gate', stage: 'design' },
      unread: [APPROVE],
      expected: false,
    },
    { name: 'a resumed paused task', task: { status: 'paused' }, unread: [RESUME], expected: true },
    { name: 'a resumed blocked task', task: { status: 'blocked' }, unread: [RESUME], expected: true },
    { name: 'a resumed failed task', task: { status: 'failed' }, unread: [RESUME], expected: true },
    { name: 'an approval of a paused task', task: { status: 'paused' }, unread: [APPROVE], expected: false },
    { name: 'a resumed running task', task: { status: 'running' }, unread: [RESUME], expected: true },
    { name: 'a resumed ready task that started', task: { status: 'ready' }, unread: [RESUME], expected: true },
    { name: 'a queued task', task: { status: 'ready', runs: [] }, unread: [RESUME], expected: false },
    { name: 'a resumed task in a brainstorm', task: { status: 'brainstorming' }, unread: [RESUME], expected: false },
    { name: 'a done task', task: { status: 'done' }, unread: [RESUME], expected: false },
    { name: 'a resume before a cancel', task: { status: 'failed' }, unread: [RESUME, CANCEL], expected: false },
  ])('$name -> $expected', ({ task, unread, expected }) => {
    expect(waitsForSlot(EngineFixtures.task({ runs: RUNS, ...task }), unread)).toBe(expected);
  });
});
