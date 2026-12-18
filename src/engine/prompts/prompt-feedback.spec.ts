import { describe, expect, it } from 'vitest';

import { FEEDBACK_OPENING, feedbackOfPrompt } from './prompt-feedback.js';

describe('feedbackOfPrompt', () => {
  it('reads the feedback to the end of the message, headings included', () => {
    const prompt = `## Task\n\n- Task: T-001\n\n${FEEDBACK_OPENING}## review.md\n\n## Findings\n\n- Too salty\n`;

    expect(feedbackOfPrompt(prompt)).toBe('## review.md\n\n## Findings\n\n- Too salty');
  });

  it('finds none in a message without feedback', () => {
    expect(feedbackOfPrompt('## Task\n\n- Task: T-001\n')).toBeUndefined();
  });
});
