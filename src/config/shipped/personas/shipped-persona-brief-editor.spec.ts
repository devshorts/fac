import { describe, expect, it } from 'vitest';

import { ShippedConfig } from '../../../testing/shipped-config.js';

const BRIEF_EDITOR_PROMPT_PHRASES = [
  'Change only brief.md',
  'Do not plan or start the work',
  'Read brief.md again at the start of every turn',
  'under "Feedback to act on"',
  'Keep the first line, `# <title>`, exactly as it is',
  "Keep the person's own words",
  'Do not invent requirements',
  'When the message is unclear, leave brief.md alone and ask',
  'reply with what you changed',
] as const;

describe('shipped brief-editor persona', () => {
  it('may write task files only', () => {
    expect(ShippedConfig.load().personas.get('brief-editor')).toMatchObject({
      runner: 'claude',
      permissions: 'task-files',
      reads: ['brief.md'],
      writes: [],
    });
  });

  it('must keep to brief.md', () => {
    const prompt = ShippedConfig.load().personas.get('brief-editor')?.prompt.replace(/\s+/g, ' ');

    for (const phrase of BRIEF_EDITOR_PROMPT_PHRASES) {
      expect(prompt).toContain(phrase);
    }
  });
});
