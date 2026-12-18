import type { ResumeFailure } from '../../../runners/runner.js';

export const RESUME_FAILURE_REASONS: Record<ResumeFailure, string> = {
  'not-started': 'the saved session did not start',
  'session-missing': 'the saved session no longer exists',
};

export function heldMessagesNote(input: { stage: string; deliveryFailure?: string }): string {
  const held = `Messages sent during "${input.stage}" are held for the next agent run`;

  return input.deliveryFailure === undefined ? held : `${held}; delivery failed: ${input.deliveryFailure}`;
}
