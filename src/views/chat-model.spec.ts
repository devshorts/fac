import { describe, expect, it } from 'vitest';

import type { InboxEvent, RunRecord } from '../tasks/task-state.js';

import { agentRun, taskView } from '../testing/fake-factory-app.js';
import { buildChat, type ChatEntry, foldChat, thinkingPersona, toolRunSummary } from './chat-model.js';

const PLAN_RUN = agentRun('r1', { stage: 'plan', persona: 'planner', startedAt: '2026-01-01T10:00:00.000Z' });
const DESIGN_RUN = agentRun('r2', { stage: 'design', persona: 'designer', startedAt: '2026-01-01T12:00:00.000Z' });

const EVENTS: InboxEvent[] = [
  { type: 'approve', stage: 'plan', at: '2026-01-01T11:00:00.000Z' },
  { type: 'pause', at: '2026-01-01T11:30:00.000Z' },
  { type: 'rename', title: 'New title', at: '2026-01-01T11:45:00.000Z' },
  { type: 'message', text: 'Keep it small.', at: '2026-01-01T12:30:00.000Z' },
  { type: 'reply', stage: 'design', text: 'Use tabs.\nNot a modal.', at: '2026-01-01T13:00:00.000Z' },
];

const RUN_CHATS = [
  { run: DESIGN_RUN, items: [{ kind: 'text' as const, text: 'Design ready.' }] },
  {
    run: PLAN_RUN,
    items: [
      { kind: 'tool' as const, text: 'Read brief.md' },
      { kind: 'text' as const, text: 'Plan written.' },
    ],
  },
];

describe('buildChat', () => {
  it('shows a split and the tasks it made', () => {
    const at = '2026-01-01T11:00:00.000Z';

    expect(buildChat([{ type: 'split', stage: 'plan', tasks: ['T-002', 'T-003'], at }], [])).toEqual([
      { kind: 'you', type: 'split', at, stage: 'plan', text: 'split into T-002, T-003' },
    ]);
  });

  it('merges your events and agent turns oldest first, leaving out pause/stop/resume/rename', () => {
    const chat = buildChat(EVENTS, RUN_CHATS);

    expect(
      chat.map(entry => (entry.kind === 'you' ? `you ${entry.type}` : `${entry.persona} ${entry.item.text}`))
    ).toEqual([
      'planner Read brief.md',
      'planner Plan written.',
      'you approve',
      'designer Design ready.',
      'you message',
      'you reply',
    ]);
  });

  it('gives a message the stage of the run that was current when it was sent', () => {
    const message = buildChat(EVENTS, RUN_CHATS).find(entry => entry.kind === 'you' && entry.type === 'message');

    expect(message).toMatchObject({ stage: 'design' });
  });
});

function tool(runId: string, stage: string, text: string): ChatEntry {
  return {
    kind: 'agent',
    runId,
    at: '2026-01-01T10:00:00.000Z',
    stage,
    persona: 'planner',
    item: { kind: 'tool', text },
  };
}

function said(runId: string, stage: string, text: string): ChatEntry {
  return {
    kind: 'agent',
    runId,
    at: '2026-01-01T10:00:00.000Z',
    stage,
    persona: 'planner',
    item: { kind: 'text', text },
  };
}

function you(stage: string | undefined, text: string): ChatEntry {
  return { kind: 'you', type: 'message', at: '2026-01-01T11:00:00.000Z', stage, text };
}

describe('foldChat', () => {
  it.each([
    {
      name: 'two tools then text fold into one tools block',
      entries: [tool('r1', 'plan', 'Bash ls'), tool('r1', 'plan', 'Edit a.ts'), said('r1', 'plan', 'Done.')],
      thinking: undefined,
      expected: ['divider plan', 'tools 2', 'message planner Done.'],
    },
    {
      name: 'one tool stays a one-call tools block',
      entries: [tool('r1', 'plan', 'Bash ls'), said('r1', 'plan', 'Done.')],
      thinking: undefined,
      expected: ['divider plan', 'tools 1', 'message planner Done.'],
    },
    {
      name: 'tools from two runs stay separate',
      entries: [tool('r1', 'plan', 'Bash ls'), tool('r2', 'plan', 'Bash pwd')],
      thinking: undefined,
      expected: ['divider plan', 'tools 1', 'tools 1'],
    },
    {
      name: 'a stage change adds a divider',
      entries: [said('r1', 'plan', 'Planned.'), said('r2', 'build', 'Built.')],
      thinking: undefined,
      expected: ['divider plan', 'message planner Planned.', 'divider build', 'message planner Built.'],
    },
    {
      name: 'a message with no stage adds no divider',
      entries: [said('r1', 'plan', 'Planned.'), you(undefined, 'Hi.')],
      thinking: undefined,
      expected: ['divider plan', 'message planner Planned.', 'message you Hi.'],
    },
    {
      name: 'thinking adds a final thinking block',
      entries: [said('r1', 'plan', 'Planned.')],
      thinking: 'planner',
      expected: ['divider plan', 'message planner Planned.', 'thinking planner'],
    },
  ])('$name', ({ entries, thinking, expected }) => {
    const blocks = foldChat(entries, thinking);

    expect(
      blocks.map(block => {
        switch (block.kind) {
          case 'divider':
            return `divider ${block.stage}`;
          case 'tools':
            return `tools ${block.calls.length}`;
          case 'message':
            return `message ${block.name} ${block.text}`;
          case 'thinking':
            return `thinking ${block.name}`;
        }
      })
    ).toEqual(expected);
  });

  it('turns an approval into the message text approved <stage>', () => {
    const entry: ChatEntry = {
      kind: 'you',
      type: 'approve',
      at: '2026-01-01T11:00:00.000Z',
      stage: 'plan',
      text: undefined,
    };

    expect(foldChat([entry], undefined).at(-1)).toEqual({
      kind: 'message',
      speaker: 'you',
      name: 'you',
      at: '2026-01-01T11:00:00.000Z',
      text: 'approved plan',
    });
  });
});

describe('toolRunSummary', () => {
  it.each([
    { calls: ['Bash a', 'Edit b', 'Bash c', 'Bash d', 'Edit e'], expected: 'ran 5 tools (Bash x3, Edit x2)' },
    { calls: ['Read a', 'Edit b'], expected: 'ran 2 tools (Read x1, Edit x1)' },
    { calls: ['Edit a', 'Read b', 'Read c', 'Edit d'], expected: 'ran 4 tools (Edit x2, Read x2)' },
  ])('$expected', ({ calls, expected }) => {
    expect(toolRunSummary(calls)).toBe(expected);
  });
});

describe('thinkingPersona', () => {
  const open: RunRecord = PLAN_RUN;
  const ended: RunRecord = { ...PLAN_RUN, endedAt: '2026-01-01T10:30:00.000Z' };
  const command: RunRecord = { ...PLAN_RUN, kind: 'command', persona: undefined, runner: undefined };

  it.each([
    { name: 'running persona run', status: 'running' as const, stale: false, run: open, expected: 'planner' },
    { name: 'ended run', status: 'running' as const, stale: false, run: ended, expected: undefined },
    { name: 'command run', status: 'running' as const, stale: false, run: command, expected: undefined },
    { name: 'stale driver', status: 'running' as const, stale: true, run: open, expected: undefined },
    { name: 'paused task', status: 'paused' as const, stale: false, run: open, expected: undefined },
  ])('$name', ({ status, stale, run, expected }) => {
    expect(thinkingPersona(taskView('T-001', { status, stale, runs: [run] }))).toBe(expected);
  });

  it.each([
    { name: 'an open run', run: open, driverAlive: true, expected: 'planner' },
    { name: 'an ended run', run: ended, driverAlive: true, expected: undefined },
    { name: 'a dead driver', run: open, driverAlive: false, expected: undefined },
  ])('is $expected at a gate with $name', ({ run, driverAlive, expected }) => {
    expect(thinkingPersona(taskView('T-001', { status: 'awaiting_gate', driverAlive, runs: [run] }))).toBe(expected);
  });

  it('is the last persona that still works when several answer', () => {
    const runs = ['salt', 'heat', 'sour'].map((persona, index) => ({
      ...agentRun(`r${index}`, { stage: 'taste', persona, startedAt: '2026-01-01T10:00:00.000Z' }),
      round: 1,
      ...(persona === 'sour' ? { endedAt: '2026-01-01T10:30:00.000Z' } : {}),
    }));

    expect(thinkingPersona(taskView('T-001', { status: 'awaiting_gate', driverAlive: true, runs }))).toBe('heat');
  });
});
