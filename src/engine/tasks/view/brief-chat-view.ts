import type { TaskState } from '../../../tasks/task-state.js';
import type { TaskStore } from '../../../tasks/task-store.js';
import type { BriefChatView } from './task-view.js';

import { hasUnreadBriefMessage, readBriefChat } from '../../../tasks/brief-chat.js';
import { isQueued } from '../../../tasks/task-state.js';

/**
 * The conversation as the task's files record it; undefined when nobody has talked to the brief agent. Never says
 * `updating`: only the lock shows whether an update runs. A failure lasts until the first stage has received the message
 * that the agent did not handle.
 */
export function briefChatView(
  store: Pick<TaskStore, 'readInbox' | 'readTaskFile'>,
  task: TaskState
): BriefChatView | undefined {
  const chat = readBriefChat(store, task.id);

  if (hasUnreadBriefMessage(store, task, chat)) {
    return { status: 'waiting', runs: chat.runs };
  }
  if (chat.readCursor === 0) {
    return undefined;
  }

  const unheard = isQueued(task) || task.inboxCursor < chat.readCursor;

  return chat.error !== undefined && unheard
    ? { status: 'failed', runs: chat.runs, error: chat.error }
    : { status: 'idle', runs: chat.runs };
}
