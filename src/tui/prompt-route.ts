import type { FactoryAppApi } from '../engine/engine-contracts.js';
import type { KeyAction } from './key-bindings.js';

import { errorMessage, FactoryError } from '../engine/errors.js';
import { isStopped, type TaskStatus } from '../tasks/task-state.js';

/** How a message to a task is delivered. */
export type PromptRoute = 'reply' | 'say' | 'say-then-resume';

const ROUTES: Readonly<Partial<Record<TaskStatus, PromptRoute>>> = {
  awaiting_gate: 'reply',
  running: 'say',
};

const ROUTE_LABELS: Readonly<Record<PromptRoute, string>> = {
  'say-then-resume': 'send and resume',
  reply: 'reply',
  say: 'send',
};

/** Footer labels that say what sending does: the key that opens the prompt and the key that sends both show it. */
export function promptLabels(route: PromptRoute | undefined): Partial<Record<KeyAction, string>> {
  if (route === undefined) {
    return {};
  }
  const label = ROUTE_LABELS[route];

  return { 'focus-prompt': label, 'send-prompt': label };
}

/** The route for a task in `status`; undefined when no run or gate takes the message now. */
export function promptRoute(status: TaskStatus): PromptRoute | undefined {
  return isStopped(status) ? 'say-then-resume' : ROUTES[status];
}

/** The message is queued and only the resume failed, so sending it again would queue it twice. */
export class ResumeAfterSayError extends FactoryError {
  constructor(taskId: string, cause: unknown) {
    super(`Sent to ${taskId}, but it did not resume: ${errorMessage(cause)}`, { cause });
  }
}

/**
 * Sends the text per route and returns the status-row text. A blocked or failed task gets the text with say first,
 * so the resumed run carries it. Throws FactoryError from app, and ResumeAfterSayError when only the resume failed.
 */
export function sendPrompt(
  app: Pick<FactoryAppApi, 'reply' | 'resume' | 'say'>,
  request: { taskId: string; route: PromptRoute; text: string }
): string {
  const { taskId, text } = request;
  switch (request.route) {
    case 'say-then-resume':
      app.say(taskId, text);
      resumeAfterSay(app, taskId);

      return `Sent to ${taskId} and resumed it.`;
    case 'reply':
      app.reply(taskId, text, 'tui');

      return `Replied to ${taskId}.`;
    case 'say':
      app.say(taskId, text);

      return `Sent to ${taskId}.`;
  }
}

function resumeAfterSay(app: Pick<FactoryAppApi, 'resume'>, taskId: string): void {
  try {
    app.resume(taskId);
  } catch (error) {
    throw new ResumeAfterSayError(taskId, error);
  }
}
