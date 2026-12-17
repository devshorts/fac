import YAML from 'yaml';
import { z } from 'zod';

import type { TaskStore } from './task-store.js';

import { errorMessage, FactoryError } from '../engine/errors.js';
import { type InboxEvent, isQueued, RunRecordSchema, type TaskState } from './task-state.js';

/** Task-folder file that keeps the conversation with the agent that updates the brief of a queued task. */
export const BRIEF_CHAT_FILE = 'brief-chat.yaml';

/** RunRecord.stage of that agent's runs; the chat shows it as their divider. */
export const BRIEF_CHAT_STAGE = 'brief';

/** Both cursors count inbox.jsonl lines, as TaskState.inboxCursor does. */
export const BriefChatSchema = z.object({
  /** Lines whose messages a successful turn handled; the driver delivers none of these messages to a stage. */
  handledCursor: z.number().int().nonnegative().default(0),
  /** Lines given to a turn, successful or not; >= handledCursor. Stops a failed turn from retrying itself. */
  readCursor: z.number().int().nonnegative().default(0),
  runs: z.array(RunRecordSchema).default([]),
  /** Why the last turn failed, was stopped or was interrupted; set while a turn runs, absent after a success. */
  error: z.string().optional(),
});
export type BriefChat = z.infer<typeof BriefChatSchema>;

/** A missing file reads as an empty conversation. Throws a FactoryError naming the file when it is unreadable. */
export function readBriefChat(store: Pick<TaskStore, 'readTaskFile'>, taskId: string): BriefChat {
  const raw = store.readTaskFile(taskId, BRIEF_CHAT_FILE);
  try {
    return BriefChatSchema.parse(raw === undefined ? {} : YAML.parse(raw));
  } catch (error) {
    const reason = error instanceof z.ZodError ? z.prettifyError(error) : errorMessage(error);
    throw new FactoryError(`Cannot read ${taskId}/${BRIEF_CHAT_FILE}: ${reason}`);
  }
}

export function writeBriefChat(store: Pick<TaskStore, 'writeTaskFile'>, taskId: string, chat: BriefChat): void {
  store.writeTaskFile(taskId, BRIEF_CHAT_FILE, YAML.stringify(BriefChatSchema.parse(chat)));
}

/** Whether a message to the task goes to the brief agent: fac writes an onboard task's brief, so only change tasks. */
export function hearsBriefMessages(task: Pick<TaskState, 'kind' | 'runs' | 'status'>): boolean {
  return task.kind === 'change' && isQueued(task);
}

/** Whether a message waits that the brief agent should hear and no turn has read. */
export function hasUnreadBriefMessage(
  store: Pick<TaskStore, 'readInbox'>,
  task: Pick<TaskState, 'id' | 'inboxCursor' | 'kind' | 'runs' | 'status'>,
  chat: Pick<BriefChat, 'readCursor'>
): boolean {
  const cursor = Math.max(task.inboxCursor, chat.readCursor);

  return hearsBriefMessages(task) && store.readInbox(task.id, cursor).events.some(event => event.type === 'message');
}

/** Whether a driver must apply any of the events: the sender of a rename saves it, and the brief agent has its own. */
export function hasEventsForDriver(
  task: Pick<TaskState, 'kind' | 'runs' | 'status'>,
  events: readonly InboxEvent[]
): boolean {
  const forBriefAgent = hearsBriefMessages(task);

  return events.some(event => event.type !== 'rename' && !(forBriefAgent && event.type === 'message'));
}
