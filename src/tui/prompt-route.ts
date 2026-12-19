import type { FactoryAppApi, SayTarget } from '../engine/engine-contracts.js';
import type { TaskState, TaskStatus } from '../tasks/task-state.js';
import type { KeyAction } from './key-bindings.js';
import type { StatusReporter } from './key-feature.js';

import { hasCurrentStageSession } from '../engine/driver/stage/stage-session.js';
import { errorMessage } from '../engine/errors.js';
import { hearsBriefMessages } from '../tasks/brief-chat.js';
import { RESUMABLE_STATUSES } from '../tasks/task-state.js';
import { sentMessage } from '../views/sent-message.js';
import { withStartOutcome } from '../views/start-outcome.js';

/**
 * How a message to a task is delivered; 'brief' goes to the agent that updates the brief of a queued task, and
 * 'brainstorm' to the agent of a held task.
 */
export type PromptRoute = 'brainstorm' | 'brief' | 'reply' | 'say' | 'say-then-resume';

/** Placeholder of every input whose text goes to the brief agent. */
export const BRIEF_PROMPT_HINT = 'update the brief; does not start the task';

const ROUTES: Readonly<Partial<Record<TaskStatus, PromptRoute>>> = {
  awaiting_gate: 'reply',
  running: 'say',
};

const ROUTE_LABELS: Readonly<Record<PromptRoute, string>> = {
  brainstorm: 'send',
  'say-then-resume': 'send and resume',
  brief: 'update brief',
  reply: 'reply',
  say: 'send',
};

/** The footer label of the key that sends, which says what sending does. */
export function promptLabels(route: PromptRoute | undefined): Partial<Record<KeyAction, string>> {
  if (route === undefined) {
    return {};
  }

  return { 'send-prompt': ROUTE_LABELS[route] };
}

/** The route of a message to the task; undefined when no agent or gate takes one now. */
export function promptRoute(task: Pick<TaskState, 'kind' | 'runs' | 'stage' | 'status'>): PromptRoute | undefined {
  if (hearsBriefMessages(task)) {
    return 'brief';
  }
  const { status } = task;
  if (status === 'brainstorming') {
    return hasCurrentStageSession(task) ? 'brainstorm' : undefined;
  }

  return RESUMABLE_STATUSES.has(status) ? 'say-then-resume' : ROUTES[status];
}

/** The status-row text for a message that say delivered to `target`. */
export function sentText(taskId: string, target: SayTarget): string {
  return target === 'brief' ? `Sent to ${taskId}; an agent updates its brief.` : `Sent to ${taskId}.`;
}

/** A message a person typed to a task. */
export interface TaskMessage {
  readonly taskId: string;
  readonly text: string;
}

/** Answers the task's gate with the text, which moves the task on; returns the status-row text. */
export function replyToGate(app: Pick<FactoryAppApi, 'reply'>, { taskId, text }: TaskMessage): string {
  return withStartOutcome(`Replied to ${taskId}.`, app.reply(taskId, text, 'tui'));
}

/** Sends the text to the task's agent and leaves a gate open; returns the status-row text. */
export function sayToAgent(app: Pick<FactoryAppApi, 'getTask' | 'say'>, { taskId, text }: TaskMessage): string {
  const { task } = app.getTask(taskId);
  const target = app.say(taskId, text);

  return target === 'brief' ? sentText(taskId, target) : sentMessage(task);
}

/** Runs `send` and puts its text or its error on the status row. True when it was sent. */
export function reportSent(status: StatusReporter, send: () => string): boolean {
  try {
    status.notify(send());

    return true;
  } catch (error) {
    status.notifyError(errorMessage(error));

    return false;
  }
}

/**
 * Sends the text per route and returns the status-row text. A paused, blocked or failed task resumes with the text,
 * which its next agent run gets. Throws FactoryError from app; nothing was sent then.
 */
export function sendPrompt(
  app: Pick<FactoryAppApi, 'reply' | 'resume' | 'say'>,
  request: TaskMessage & { readonly route: PromptRoute }
): string {
  const { taskId, text } = request;
  switch (request.route) {
    case 'say-then-resume':
      return withStartOutcome(`Sent to ${taskId} and resumed it.`, app.resume(taskId, { text }));
    case 'reply':
      return replyToGate(app, request);
    case 'brainstorm':
    case 'brief':
    case 'say':
      return sentText(taskId, app.say(taskId, text));
  }
}
