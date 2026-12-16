import { describe, expect, it } from 'vitest';

import { ShippedConfig } from '../testing/shipped-config.js';

const PLANNER_SPLIT_PHRASES = [
  'Before you finish the plan, estimate',
  '## Estimate',
  '## Parts',
  'never ask a person',
  'One, when it adds no more than about 600 lines',
  'Two, when it adds more',
  'Never more than three',
  'this task is a part of another: it is already split',
  'the parts merge one after another, in order',
  'nothing a user can reach is half built',
  'Write part-2.md, and part-3.md when there are three',
  'End with `NEEDS_HUMAN: NO`',
] as const;

describe('shipped planner persona', () => {
  it('ships the change limit that decides the task size', () => {
    const prompt = ShippedConfig.load().personas.get('planner')?.prompt.replace(/\s+/g, ' ');

    expect(prompt).toContain('about 600 lines of production code');
    expect(prompt).toContain('every changed file except specs and test fixtures');
  });

  it('estimates the change and splits it into ordered parts without asking', () => {
    const prompt = ShippedConfig.load().personas.get('planner')?.prompt.replace(/\s+/g, ' ');

    for (const phrase of PLANNER_SPLIT_PHRASES) {
      expect(prompt).toContain(phrase);
    }
  });

  it('runs on opus', () => {
    expect(ShippedConfig.load().personas.get('planner')?.model).toBe('opus');
  });
});
