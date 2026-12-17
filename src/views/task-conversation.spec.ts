import { describe, expect, it, onTestFinished } from 'vitest';

import { GateFixture } from '../testing/gate-fixture.js';
import { RunChatCache } from './run-chat-cache.js';
import { type Conversation, conversationOf, readConversation } from './task-conversation.js';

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
