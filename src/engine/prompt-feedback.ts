/** What comes before the feedback in an agent's first message; the feedback runs to the end of the message. */
export const FEEDBACK_OPENING = '## Feedback to act on\n\nAddress this feedback in this run:\n\n';

/** The feedback a first message holds; undefined when it has none. */
export function feedbackOfPrompt(firstMessage: string): string | undefined {
  const start = firstMessage.indexOf(FEEDBACK_OPENING);

  return start < 0 ? undefined : firstMessage.slice(start + FEEDBACK_OPENING.length).trim();
}
