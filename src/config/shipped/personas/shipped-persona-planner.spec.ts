import { describe, expect, it } from 'vitest';

import { ShippedConfig } from '../../../testing/shipped-config.js';
import { sizeCapOf } from '../../schema.js';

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

  it('names the same limit as the sizeCap of the plan stage', () => {
    const { workflow, personas } = ShippedConfig.load();
    const prompt = personas.get('planner')?.prompt.replace(/\s+/g, ' ');
    const caps = workflow.stages.flatMap(stage => sizeCapOf(stage)?.maxLines ?? []);

    expect(caps).toHaveLength(1);
    expect(prompt).toContain(`about ${caps[0]} lines of production code`);
  });

  it('states the size of the whole task in the form fac reads', () => {
    const prompt = ShippedConfig.load().personas.get('planner')?.prompt.replace(/\s+/g, ' ');

    expect(prompt).toContain('Count the whole task, also when you split it');
    expect(prompt).toContain('as the Planned size section');
  });

  it('proposes separate tasks only when the brief or a reply asks for them', () => {
    const prompt = ShippedConfig.load().personas.get('planner')?.prompt.replace(/\s+/g, ' ');

    for (const phrase of [
      'Only when brief.md or a human reply asks for separate tasks',
      'write split.json and the brief file of each task',
      'write no part files',
      'keep plan.md a plan for the whole task',
      '## Proposed split',
    ]) {
      expect(prompt).toContain(phrase);
    }
  });

  it('runs on opus', () => {
    expect(ShippedConfig.load().personas.get('planner')?.model).toBe('opus');
  });

  it('ends a task that needs no change with NO_CHANGES', () => {
    const prompt = ShippedConfig.load().personas.get('planner')?.prompt.replace(/\s+/g, ' ');

    expect(prompt).toContain('NO_CHANGES: YES <one-line reason>');
    expect(prompt).toContain('write that finding and its evidence in plan.md');
    expect(prompt).toContain('Never use it when anything is left to change or a person must decide.');
  });
});
