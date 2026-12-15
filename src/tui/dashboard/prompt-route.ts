import type { FactoryAppApi } from '../../engine/engine-contracts.js';
import type { TaskStatus } from '../../tasks/task-state.js';

/** How the dashboard prompt delivers its text. */
export type PromptRoute = 'say-then-resume' | 'reply' | 'say';

const ROUTES: Readonly<Partial<Record<TaskStatus, PromptRoute>>> = {
  blocked: 'say-then-resume',
  failed: 'say-then-resume',
  awaiting_gate: 'reply',
  running: 'say',
};

/** The route for a task in `status`; undefined when the prompt has nothing to send to. */
export function promptRoute(status: TaskStatus): PromptRoute | undefined {
  return ROUTES[status];
}

/**
 * Sends the text per route and returns the status-row text. A blocked or failed task gets the text with say first,
 * so the resumed run carries it. Throws FactoryError from app.
 */
export function sendPrompt(
  app: Pick<FactoryAppApi, 'say' | 'reply' | 'resume'>,
  request: { taskId: string; route: PromptRoute; text: string },
): string {
  const { taskId, text } = request;
  switch (request.route) {
    case 'say-then-resume':
      app.say(taskId, text);
      app.resume(taskId);
      return `Sent to ${taskId} and resumed it.`;
    case 'reply':
      app.reply(taskId, text);
      return `Replied to ${taskId}.`;
    case 'say':
      app.say(taskId, text);
      return `Sent to ${taskId}.`;
  }
}
