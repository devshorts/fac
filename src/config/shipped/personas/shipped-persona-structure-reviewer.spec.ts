import { describe, expect, it } from 'vitest';

import { ShippedConfig } from '../../../testing/shipped-config.js';
import { personaEntries } from '../../schema.js';

const STRUCTURE_PROMPT_PHRASES = [
  'Read CLAUDE.md, AGENTS.md and every file in .factory/context first',
  "Do not report code that already follows the repo's conventions",
  'git diff <FAC_BASE_REF>...HEAD',
  'Duplication:',
  'Leaking abstractions:',
  'Single responsibility:',
  'Generics and types:',
  'Organization:',
  'Cleanliness:',
  'severity (high, medium or low), file:line, the problem, the concrete fix, and the existing code to reuse',
  'Medium and low findings never fail the stage',
  'VERDICT: FAIL when any high finding is open',
  'VERDICT: PASS otherwise',
  'If structure.md already exists, this is a re-run',
  'Do not edit code',
] as const;

describe('shipped structure-reviewer persona', () => {
  it('ships the settings the default workflow depends on', () => {
    expect(ShippedConfig.load().personas.get('structure-reviewer')).toMatchObject({
      runner: 'claude',
      permissions: 'task-files',
      verdict: true,
      writes: ['structure.md'],
    });
  });

  it('ships the six checks, finding format and verdict rule', () => {
    const prompt = ShippedConfig.load().personas.get('structure-reviewer')?.prompt.replace(/\s+/g, ' ');

    for (const phrase of STRUCTURE_PROMPT_PHRASES) {
      expect(prompt).toContain(phrase);
    }
    expect(prompt).not.toContain('$FAC_BASE_REF');
  });

  it('ships no text that says a medium finding fails the stage', () => {
    const { personas, workflow } = ShippedConfig.load();
    const persona = personas.get('structure-reviewer');

    const stage = workflow.stages.find(candidate =>
      personaEntries(candidate).some(entry => entry.persona === 'structure-reviewer')
    );

    for (const text of [persona?.prompt, persona?.description, stage?.description]) {
      expect(text).toContain('high finding');
      expect(text).not.toMatch(/high or medium/);
    }
  });

  it('lists its own open medium findings in structure-followups.md', () => {
    const prompt = ShippedConfig.load().personas.get('structure-reviewer')?.prompt.replace(/\s+/g, ' ');

    for (const phrase of [
      'write structure-followups.md in the task folder with every open medium finding from structure.md',
      'file:line, the problem and the fix',
      'When there are none, do not create the file',
      'If structure-followups.md exists from an earlier run, rewrite it to the findings open now, or to empty content when none remain',
    ]) {
      expect(prompt).toContain(phrase);
    }
  });

  it('knows that the code reviewer runs at the same time', () => {
    const prompt = ShippedConfig.load().personas.get('structure-reviewer')?.prompt.replace(/\s+/g, ' ');

    expect(prompt).toContain('the code reviewer, which runs at the same time');
  });

  it('runs on sonnet', () => {
    expect(ShippedConfig.load().personas.get('structure-reviewer')?.model).toBe('sonnet');
  });

  it('reviews the incremental diff against FAC_PREV_HEAD on a re-run', () => {
    const prompt = ShippedConfig.load().personas.get('structure-reviewer')?.prompt.replace(/\s+/g, ' ');

    expect(prompt).toContain('git diff <FAC_PREV_HEAD>..HEAD');
    expect(prompt).not.toContain('$FAC_PREV_HEAD');
  });
});
