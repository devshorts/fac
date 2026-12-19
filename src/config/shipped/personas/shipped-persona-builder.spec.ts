import { describe, expect, it } from 'vitest';

import { requiredValue } from '../../../testing/required-value.js';
import { ShippedConfig } from '../../../testing/shipped-config.js';

describe('shipped builder persona', () => {
  it('ships the settings the default workflow depends on', () => {
    const persona = ShippedConfig.load().personas.get('builder');

    expect(persona).toMatchObject({ permissions: 'full' });
    expect(persona?.reads).toContain('structure.md');
  });

  it('tells the builder what to do when plan.md does not exist', () => {
    const prompt = ShippedConfig.load().personas.get('builder')?.prompt.replace(/\s+/g, ' ');

    expect(prompt).toContain('When plan.md does not exist');
  });

  it('runs affected tests while iterating and the full check once', () => {
    const prompt = ShippedConfig.load().personas.get('builder')?.prompt.replace(/\s+/g, ' ');

    expect(prompt).toContain('run only the tests your change affects, the linter and a type check');
    expect(prompt).toContain('full check once, just before the final commit');
    expect(prompt).toContain('literal FAC_VAR_CHECK value');
  });

  it('keeps to part 1 of a split task', () => {
    const prompt = ShippedConfig.load().personas.get('builder')?.prompt.replace(/\s+/g, ' ');

    expect(prompt).toContain('When plan.md has a Parts section');
  });

  it('runs on the account default model', () => {
    const persona = requiredValue(ShippedConfig.load().personas.get('builder'), 'builder persona');

    expect(persona.model).toBeUndefined();
  });

  it('ends a task that needs no change with NO_CHANGES', () => {
    const prompt = ShippedConfig.load().personas.get('builder')?.prompt.replace(/\s+/g, ' ');

    expect(prompt).toContain('NO_CHANGES: YES <one-line reason>');
    expect(prompt).toContain('check the claim against the code first');
    expect(prompt).toContain('Never use it when anything is left to change or a person must decide.');
  });

  it('reads README only when the task edits it or user-facing docs', () => {
    const prompt = ShippedConfig.load().personas.get('builder')?.prompt.replace(/\s+/g, ' ');

    expect(prompt).not.toContain('CONTRIBUTING.md, README)');
    expect(prompt).toContain('Read README only when the task edits it or user-facing docs.');
  });
});

describe('shipped low-effort settings', () => {
  it('are left for each repo to set', () => {
    const { personas, workflow } = ShippedConfig.load();

    expect([...personas.values()].filter(persona => persona.lowEffort !== undefined)).toEqual([]);
    expect(workflow.stages.filter(stage => 'fixWith' in stage)).toEqual([]);
  });
});
