import type { FactoryAppApi, TaskView } from '../engine/engine-contracts.js';
import type { InboxEvent } from '../tasks/task-state.js';
import type { RunChatCache } from './run-chat-cache.js';

import { conversationRuns } from '../engine/tasks/view/task-view.js';
import { BRIEF_CHAT_STAGE } from '../tasks/brief-chat.js';
import { buildChat, type ChatBlock, type ChatEntry, foldChat, type RunChat } from './chat-model.js';
import { briefFailure, workingPersonas } from './task-labels.js';

/** What a task's conversation is built from. */
export interface ConversationSources {
  readonly events: readonly InboxEvent[];
  readonly runChats: readonly RunChat[];
}

export interface Conversation {
  readonly entries: readonly ChatEntry[];
  /**
   * The entries folded for display, then a thinking block for each persona at work, or why the last update of the brief
   * failed.
   */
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

/** The agent that updates the brief, else the personas at work on the stage. */
function thinkingPersonas(view: TaskView): string[] {
  if (view.briefChat?.status === 'updating') {
    return [view.briefChat.runs.at(-1)?.persona ?? BRIEF_CHAT_STAGE];
  }

  return workingPersonas(view);
}

export function conversationOf(view: TaskView, { events, runChats }: ConversationSources): Conversation {
  const entries = buildChat(events, runChats);

  const blocks = foldChat(entries, thinkingPersonas(view));
  const failure = briefFailure(view.briefChat);

  return { entries, blocks: failure === undefined ? blocks : [...blocks, { kind: 'failure', text: failure }] };
}

/** The blocks of the task's conversation, from its inbox and run logs. */
export function conversationBlocks(
  app: Pick<FactoryAppApi, 'inboxEvents'>,
  sources: { readonly view: TaskView; readonly chats: RunChatCache }
): readonly ChatBlock[] {
  return conversationOf(sources.view, readConversation(app, sources)).blocks;
}
