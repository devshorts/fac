import { describe, expect, it } from 'vitest';

import { requiredValue } from '../../../testing/required-value.js';
import { ShippedConfig } from '../../../testing/shipped-config.js';
import { personaEntries } from '../../schema.js';

describe('shipped reviewer persona', () => {
  it('ships the settings the default workflow depends on', () => {
    expect(ShippedConfig.load().personas.get('reviewer')).toMatchObject({
      verdict: true,
      writes: ['review.md', 'pr-description.md'],
    });
  });

  it('leaves the check to the builder and CI', () => {
    const reviewer = ShippedConfig.load().personas.get('reviewer');
    const prompt = reviewer?.prompt.replace(/\s+/g, ' ');

    expect(reviewer?.runsCheck).toBe(false);
    expect(prompt).not.toContain('FAC_VAR_CHECK');
    expect(prompt).toContain("Do not run the repo's checks");
    expect(prompt).toContain('CI runs the check');
  });

  it('fails only on high findings', () => {
    const prompt = ShippedConfig.load().personas.get('reviewer')?.prompt.replace(/\s+/g, ' ');

    expect(prompt).toContain(
      'high wrong behavior, data loss, a security hole, or an unmet acceptance criterion; ' +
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

    const stage = workflow.stages.find(candidate =>
      personaEntries(candidate).some(entry => entry.persona === 'reviewer')
    );

    for (const text of [persona?.prompt, persona?.description, stage?.description]) {
      expect(text).toContain('high finding');
      expect(text).not.toMatch(/high or medium/);
    }
  });

  it('lists its own open medium findings in followups.md', () => {
    const reviewer = ShippedConfig.load().personas.get('reviewer');
    const prompt = reviewer?.prompt.replace(/\s+/g, ' ');

    expect(reviewer?.reads).not.toContain('structure.md');
    expect(prompt).not.toContain('structure.md');

    for (const phrase of [
      'write followups.md in the task folder with every open medium finding from review.md',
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

  it('ends a task that needs no change with NO_CHANGES', () => {
    const prompt = ShippedConfig.load().personas.get('reviewer')?.prompt.replace(/\s+/g, ' ');

    expect(prompt).toContain('NO_CHANGES: YES <one-line reason>');
    expect(prompt).toContain('when the branch has no commits');
    expect(prompt).toContain('Never use it when anything is left to change or a person must decide.');
  });

  it('reviews the incremental diff against FAC_PREV_HEAD on a re-review', () => {
    const prompt = ShippedConfig.load().personas.get('reviewer')?.prompt.replace(/\s+/g, ' ');

    expect(prompt).toContain('git diff <FAC_PREV_HEAD>..HEAD');
    expect(prompt).not.toContain('$FAC_PREV_HEAD');
  });
});
