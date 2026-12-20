import { describe, expect, it, onTestFinished } from 'vitest';

import type { RunRecord } from '../tasks/task-state.js';

import { agentRun, taskView } from '../testing/fake-factory-app.js';
import { GateFixture } from '../testing/gate-fixture.js';
import { RunChatCache } from './run-chat-cache.js';
import { type Conversation, conversationBlocks, conversationOf, readConversation } from './task-conversation.js';

function spokenTexts({ blocks }: Conversation): string[] {
  return blocks.flatMap(block => (block.kind === 'message' ? [`${block.name}: ${block.text}`] : []));
}

describe('the conversation of a task at a gate', () => {
  it('shows the question, the agent at work on it, then the answer', async () => {
    const h = GateFixture.harness();
    onTestFinished(() => h.dispose());
    const gated = await GateFixture.awaitingTask(h, {});
    const chats = new RunChatCache(h.app);

    const read = () => {
      const view = h.app.getTask(gated.id);

      return conversationOf(view, readConversation(h.app, { view, chats }));
    };

    let asked: Conversation | undefined;

    const readWhileAnswering = () => {
      asked = read();
    };

    h.app.say(gated.id, 'What does the second store cost?');
    h.runner.enqueue({ turns: [{ text: 'It costs nothing.', during: readWhileAnswering }] });
    await h.drive(gated.id);
    const answered = read();

    expect(asked?.blocks.at(-1)).toEqual({ kind: 'thinking', name: 'synthesizer' });

    expect(spokenTexts(answered).slice(-2)).toEqual([
      'you: What does the second store cost?',
      'synthesizer: It costs nothing.',
    ]);

    expect(answered.blocks.filter(block => block.kind === 'divider')).toHaveLength(1);
    expect(answered.blocks.at(-1)?.kind).toBe('message');
    expect(answered.entries).toHaveLength(3);
  });
});

describe('the conversation of a queued task', () => {
  const run = agentRun('b1', { stage: 'brief', persona: 'editor', startedAt: '2026-01-01T09:00:00.000Z' });

  it.each<{ status: 'idle' | 'updating' | 'waiting'; runs: RunRecord[]; thinking: string[] }>([
    { status: 'updating', runs: [run], thinking: ['editor'] },
    { status: 'updating', runs: [], thinking: ['brief'] },
    { status: 'waiting', runs: [run], thinking: [] },
    { status: 'idle', runs: [run], thinking: [] },
  ])('names $thinking at work on the brief while $status with $runs.length runs', ({ status, runs, thinking }) => {
    const view = taskView('T-001', { status: 'ready', briefChat: { status, runs } });

    expect(conversationOf(view, { events: [], runChats: [] }).blocks).toEqual(
      thinking.map(name => ({ kind: 'thinking', name }))
    );
  });
});

describe('conversationBlocks', () => {
  it('folds the inbox and the run logs of a task as conversationOf does', async () => {
    const h = GateFixture.harness();
    onTestFinished(() => h.dispose());
    const gated = await GateFixture.awaitingTask(h, {});
    const chats = new RunChatCache(h.app);
    h.app.say(gated.id, 'What does the second store cost?');
    const view = h.app.getTask(gated.id);

    const blocks = conversationBlocks(h.app, { view, chats });

    expect(blocks).toEqual(conversationOf(view, readConversation(h.app, { view, chats })).blocks);

    expect(blocks.some(block => block.kind === 'message' && block.text === 'What does the second store cost?')).toBe(
      true
    );
  });
});
