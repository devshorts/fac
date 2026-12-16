import { describe, expect, it } from 'vitest';

import { requiredValue } from '../testing/required-value.js';
import { ShippedConfig } from '../testing/shipped-config.js';

describe('shipped reviewer persona', () => {
  it('ships the settings the default workflow depends on', () => {
    expect(ShippedConfig.load().personas.get('reviewer')).toMatchObject({
      verdict: true,
      writes: ['review.md', 'pr-description.md'],
    });
  });

  it('runs vars.check and fails on a failing or refused check', () => {
    const prompt = ShippedConfig.load().personas.get('reviewer')?.prompt.replace(/\s+/g, ' ');

    expect(prompt).toContain('run the literal FAC_VAR_CHECK value in the worktree');
    expect(prompt).toContain('record a high finding that names the failing command and quotes the failing output');
    expect(prompt).toContain('end with `VERDICT: FAIL`');

    expect(prompt).toContain(
      'If the tool permissions refuse the command, record a high finding that says the check could not run'
    );

    expect(prompt).toContain('When FAC_VAR_CHECK is empty or absent, judge the checks from the diff');
  });

  it('fails only on high findings', () => {
    const prompt = ShippedConfig.load().personas.get('reviewer')?.prompt.replace(/\s+/g, ' ');

    expect(prompt).toContain(
      'high wrong behavior, data loss, a security hole, an unmet acceptance criterion, or checks that fail or could not run; ' +
        'an acceptance criterion without a test is unmet'
    );

    expect(prompt).toContain(
      'medium a real defect that will bite later, a missing test for behavior outside the acceptance criteria,'
    );

    expect(prompt).toContain('Medium and low findings never fail the stage');
    expect(prompt).toContain('VERDICT: FAIL when any high finding is open');
    expect(prompt).toContain('VERDICT: PASS otherwise');
  });

  it('ships no text that says a medium finding fails the stage', () => {
    const { personas, workflow } = ShippedConfig.load();
    const persona = personas.get('reviewer');
    const stage = workflow.stages.find(candidate => 'persona' in candidate && candidate.persona === 'reviewer');

    for (const text of [persona?.prompt, persona?.description, stage?.description]) {
      expect(text).toContain('high finding');
      expect(text).not.toMatch(/high or medium/);
    }
  });

  it('lists the open medium findings of both reviews in followups.md', () => {
    const reviewer = ShippedConfig.load().personas.get('reviewer');
    const prompt = reviewer?.prompt.replace(/\s+/g, ' ');

    expect(reviewer?.reads).toContain('structure.md');

    for (const phrase of [
      'write followups.md in the task folder with every open medium finding from structure.md and review.md',
      'file:line, the problem and the fix',
      'When there are none, do not create the file',
      'If followups.md exists from an earlier run, rewrite it to the findings open now, or to empty content when none remain',
    ]) {
      expect(prompt).toContain(phrase);
    }
  });

  it('tells the reviewer what to do when plan.md does not exist', () => {
    const prompt = ShippedConfig.load().personas.get('reviewer')?.prompt.replace(/\s+/g, ' ');

    expect(prompt).toContain('When plan.md does not exist');
  });

  it('keeps to part 1 of a split task', () => {
    const prompt = ShippedConfig.load().personas.get('reviewer')?.prompt.replace(/\s+/g, ' ');

    expect(prompt).toContain('When plan.md has a Parts section');
  });

  it('runs on the account default model', () => {
    const persona = requiredValue(ShippedConfig.load().personas.get('reviewer'), 'reviewer persona');

    expect(persona.model).toBeUndefined();
  });
});
