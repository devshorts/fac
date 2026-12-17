import type { FactoryAppApi, TaskView } from '../engine/engine-contracts.js';
import type { InboxEvent } from '../tasks/task-state.js';
import type { RunChatCache } from './run-chat-cache.js';

import { conversationRuns } from '../engine/task-view.js';
import { buildChat, type ChatBlock, type ChatEntry, foldChat, type RunChat } from './chat-model.js';
import { workingPersonas } from './task-labels.js';

/** What a task's conversation is built from. */
export interface ConversationSources {
  readonly events: readonly InboxEvent[];
  readonly runChats: readonly RunChat[];
}

export interface Conversation {
  readonly entries: readonly ChatEntry[];
  /** The entries folded for display, then a thinking block for each persona at work. */
  readonly blocks: readonly ChatBlock[];
}

/** Reads the inbox and the run logs of one task. */
export function readConversation(
  app: Pick<FactoryAppApi, 'inboxEvents'>,
  { view, chats }: { readonly view: TaskView; readonly chats: RunChatCache }
): ConversationSources {
  const taskId = view.task.id;

  return { events: app.inboxEvents(taskId), runChats: chats.read(taskId, conversationRuns(view)) };
}

export function conversationOf(view: TaskView, { events, runChats }: ConversationSources): Conversation {
  const entries = buildChat(events, runChats);

  return { entries, blocks: foldChat(entries, workingPersonas(view)) };
}
