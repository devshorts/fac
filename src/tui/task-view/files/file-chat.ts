import type { FactoryAppApi, NewTaskResult } from '../../../engine/engine-contracts.js';
import type { ChangedFile, ChangedHunk } from '../../../git/change-set.js';
import type { FileChatStatus } from './files-panes.js';

import { onOneLine } from '../../../config/parsing/one-line.js';
import { errorMessage } from '../../../engine/errors.js';
import { type TaskState, TERMINAL_STATUSES } from '../../../tasks/task-state.js';
import { contextDetail, fileContextPrefix } from '../../../views/changed-files.js';
import { BRIEF_PROMPT_HINT, promptRoute, type PromptRoute, sendPrompt } from '../../prompt-route.js';
import { span, type Span } from '../../text/styled-text.js';
import { terminalText } from '../../text/terminal-text.js';
import { truncateStart } from '../../text/word-wrap.js';

/** How a message about a changed file is delivered. */
export type FileChatRoute = 'new-task' | PromptRoute;

/**
 * A question about a file does not resume a task that a person paused. A ready task that has run keeps the message for
 * its next run; a done, cancelled or split one has none, so the message starts a new task.
 */
export function fileChatRoute(task: Pick<TaskState, 'kind' | 'runs' | 'stage' | 'status'>): FileChatRoute {
  if (task.status === 'paused') {
    return 'say';
  }

  return promptRoute(task) ?? (TERMINAL_STATUSES.has(task.status) ? 'new-task' : 'say');
}

/** What a message is about. hunk: undefined for a file without hunks, such as a binary one. */
export interface FileChatSubject {
  readonly task: Pick<TaskState, 'id' | 'kind' | 'runs' | 'stage' | 'status'>;
  readonly file: ChangedFile;
  readonly hunk: ChangedHunk | undefined;
}

/** Sends the text with its file and lines in front, and returns the confirmation. Throws what app throws. */
export function sendFileChat(
  app: Pick<FactoryAppApi, 'newTask' | 'reply' | 'resume' | 'say'>,
  request: FileChatSubject & { readonly text: string }
): Span[] {
  const { task, file, hunk, text } = request;
  const route = fileChatRoute(task);
  const context = fileContextPrefix(file, hunk);
  if (route === 'new-task') {
    const title = `Follow up on ${file.path} (${task.id})`;

    return createdSpans(app.newTask({ title, brief: `${context}\n\n${text}`, after: [] }), title);
  }
  sendPrompt(app, { taskId: task.id, route, text: `${context} ${text}` });

  return [
    span(SENT_WORDS[route](task), 'green'),
    span(' The answer appears in Chat.  ', 'text'),
    span(`"${text}"`, 'dim'),
  ];
}

const SENT_WORDS: Readonly<Record<PromptRoute, (task: FileChatSubject['task']) => string>> = {
  brief: () => 'Sent to update the brief.',
  brainstorm: () => 'Sent.',
  say: () => 'Sent.',
  reply: task => `Replied to the ${task.stage} gate.`,
  'say-then-resume': task => `Sent and resumed ${task.id}.`,
};

function createdSpans({ task, started }: NewTaskResult, title: string): Span[] {
  const outcome = started ? 'started' : 'queued until a slot is free';

  return [span(`Created ${task.id}; ${outcome}.`, 'green'), span(`  ${terminalText(title)}`, 'text')];
}

/** The engine's own message; it may hold line breaks, which a status row cannot. */
export function sendFailureStatus(error: unknown): FileChatStatus {
  const message = terminalText(onOneLine(errorMessage(error)));

  return { spans: [span(`Not sent: ${message}`, 'red')], error: true };
}

function destination(task: FileChatSubject['task'], persona: string | undefined): string {
  const agent = `To ${persona ?? 'the agent'}`;
  switch (fileChatRoute(task)) {
    case 'brief':
      return 'Update the brief';
    case 'brainstorm':
    case 'say':
      return agent;
    case 'reply':
      return `Reply to the ${task.stage} gate`;
    case 'say-then-resume':
      return `${agent}, then resume`;
    case 'new-task':
      return 'New follow-up task';
  }
}

/** Where the message goes and what it is about; the path loses its start when the title does not fit. */
export function fileChatTitle(
  request: FileChatSubject & { readonly persona: string | undefined; readonly width: number }
): string {
  const { task, persona, file, hunk, width } = request;
  const lead = `${destination(task, persona)}: `;
  const detail = ` ${contextDetail(file, hunk)}`;

  return `${lead}${truncateStart(terminalText(file.path), width - lead.length - detail.length)}${detail}`;
}

export function fileChatPlaceholder(route: FileChatRoute, hunk: ChangedHunk | undefined): string {
  switch (route) {
    case 'brief':
      return BRIEF_PROMPT_HINT;
    case 'brainstorm':
    case 'say':
      return `type a question about ${hunk === undefined ? 'this file' : 'these lines'}`;
    case 'reply':
      return 'type a reply; the stage runs again with it';
    case 'say-then-resume':
      return 'type a message; the task resumes with it';
    case 'new-task':
      return 'describe the follow-up task';
  }
}
