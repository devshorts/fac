import { describe, expect, it } from 'vitest';

import type { InboxEvent } from '../tasks/task-state.js';

import { agentRun } from '../testing/fake-factory-app.js';
import { buildChat, type ChatEntry, foldChat, lastReply, toolRunSummary } from './chat-model.js';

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

  it('shows the text of a resume as your message, and nothing for a resume without text', () => {
    const at = '2026-01-01T12:30:00.000Z';

    const chat = buildChat(
      [
        { type: 'resume', at },
        { type: 'resume', text: 'Use Redis.', at },
      ],
      RUN_CHATS
    );

    expect(chat.filter(entry => entry.kind === 'you')).toEqual([
      { kind: 'you', type: 'message', at, stage: 'design', text: 'Use Redis.' },
    ]);
  });

  it('gives a message the stage of the run that was current when it was sent', () => {
    const message = buildChat(EVENTS, RUN_CHATS).find(entry => entry.kind === 'you' && entry.type === 'message');

    expect(message).toMatchObject({ stage: 'design' });
  });

  it('names a scope run after its persona and folder', () => {
    const run = {
      ...agentRun('r3', { stage: 'review', persona: 'reviewer', startedAt: '2026-01-01T14:00:00.000Z' }),
      scope: 'a/b',
    };

    const chat = buildChat([], [{ run, items: [{ kind: 'text', text: 'Looks fine.' }] }]);

    expect(chat).toMatchObject([{ kind: 'agent', persona: 'reviewer for a/b' }]);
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

function timed(entry: ChatEntry, durationMs: number): ChatEntry {
  return entry.kind === 'agent' ? { ...entry, item: { ...entry.item, durationMs } } : entry;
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
      thinking: [],
      expected: ['divider plan', 'tools 2', 'message planner Done.'],
    },
    {
      name: 'one tool stays a one-call tools block',
      entries: [tool('r1', 'plan', 'Bash ls'), said('r1', 'plan', 'Done.')],
      thinking: [],
      expected: ['divider plan', 'tools 1', 'message planner Done.'],
    },
    {
      name: 'tools from two runs stay separate',
      entries: [tool('r1', 'plan', 'Bash ls'), tool('r2', 'plan', 'Bash pwd')],
      thinking: [],
      expected: ['divider plan', 'tools 1', 'tools 1'],
    },
    {
      name: 'a stage change adds a divider',
      entries: [said('r1', 'plan', 'Planned.'), said('r2', 'build', 'Built.')],
      thinking: [],
      expected: ['divider plan', 'message planner Planned.', 'divider build', 'message planner Built.'],
    },
    {
      name: 'a message with no stage adds no divider',
      entries: [said('r1', 'plan', 'Planned.'), you(undefined, 'Hi.')],
      thinking: [],
      expected: ['divider plan', 'message planner Planned.', 'message you Hi.'],
    },
    {
      name: 'one working persona adds a final thinking block',
      entries: [said('r1', 'plan', 'Planned.')],
      thinking: ['planner'],
      expected: ['divider plan', 'message planner Planned.', 'thinking planner'],
    },
    {
      name: 'several working personas add a thinking block each, in order',
      entries: [said('r1', 'plan', 'Planned.')],
      thinking: ['salt', 'heat', 'sour'],
      expected: ['divider plan', 'message planner Planned.', 'thinking salt', 'thinking heat', 'thinking sour'],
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
          case 'failure':
            return `failure ${block.text}`;
        }
      })
    ).toEqual(expected);
  });

  it('keeps each tool item, with its duration, in the tools block', () => {
    const blocks = foldChat([timed(tool('r1', 'plan', 'Bash pnpm test'), 2400), tool('r1', 'plan', 'Edit a.ts')], []);

    expect(blocks.at(-1)).toEqual({
      kind: 'tools',
      at: '2026-01-01T10:00:00.000Z',
      calls: [
        { kind: 'tool', text: 'Bash pnpm test', durationMs: 2400 },
        { kind: 'tool', text: 'Edit a.ts' },
      ],
    });
  });

  it('turns an approval into the message text approved <stage>', () => {
    const entry: ChatEntry = {
      kind: 'you',
      type: 'approve',
      at: '2026-01-01T11:00:00.000Z',
      stage: 'plan',
      text: undefined,
    };

    expect(foldChat([entry], []).at(-1)).toEqual({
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

describe('lastReply', () => {
  const said = (text: string) => ({ kind: 'text' as const, text });
  const called = (text: string) => ({ kind: 'tool' as const, text });

  it('is the last text of the last run', () => {
    const chats = [
      { run: PLAN_RUN, items: [said('Planned.')] },
      { run: DESIGN_RUN, items: [said('Looking.'), said('Design ready.'), called('Bash ls')] },
    ];

    expect(lastReply(chats)).toEqual({ persona: 'designer', text: 'Design ready.' });
  });

  it('is undefined when the last run said nothing, or none ran', () => {
    const silent = { run: DESIGN_RUN, items: [called('Bash ls')] };

    expect(lastReply([{ run: PLAN_RUN, items: [said('Planned.')] }, silent])).toBeUndefined();
    expect(lastReply([])).toBeUndefined();
  });
});
