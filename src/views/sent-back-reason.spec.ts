import { describe, expect, it } from 'vitest';

import type { StageFailure } from '../tasks/task-state.js';

import { TastingWorkflow } from '../testing/tasting-workflow.js';
import { sentBackReason } from './sent-back-reason.js';

function reasonFor(context: string, failure: Partial<StageFailure> = {}) {
  const lastFailure = { stage: 'taste', reason: 'heat verdict FAIL', context, ...failure };

  return sentBackReason({ config: new TastingWorkflow().config(), task: { lastFailure } });
}

describe('sentBackReason', () => {
  it('is undefined while no stage has failed', () => {
    expect(sentBackReason({ config: new TastingWorkflow().config(), task: {} })).toBeUndefined();
  });

  it('gives the stage, the reason and the findings as the persona wrote them', () => {
    const context = [
      'heat verdict FAIL',
      '## heat.md',
      '# Heat check',
      'Too hot.',
      '## Findings',
      '- The sauce burns\n  at full heat\n- Stir it',
      '## Summary',
      'Cook it again.',
    ].join('\n\n');

    expect(reasonFor(context)).toEqual({
      stage: 'taste',
      reason: 'heat verdict FAIL',
      findings: [{ file: 'heat.md', lines: ['- The sauce burns', '  at full heat', '- Stir it'] }],
    });
  });

  it('gives one excerpt per file, in run order, those of a persona that passed included', () => {
    const context = [
      '## salt.md\n\n## Findings\n\nNone',
      'heat verdict FAIL',
      '## heat.md\n\n## Findings\n\n- Burns',
      'sour verdict FAIL',
      '## sour.md\n\n## Findings\n\n- Flat',
    ].join('\n\n');

    const reason = 'heat verdict FAIL; sour verdict FAIL';

    expect(reasonFor(context, { reason })?.findings).toEqual([
      { file: 'salt.md', lines: ['None'] },
      { file: 'heat.md', lines: ['- Burns'] },
      { file: 'sour.md', lines: ['- Flat'] },
    ]);
  });

  it('names no file when the text before the section names none', () => {
    expect(reasonFor('Tasted.\n\n## Findings\n\n- Flat\n\nVERDICT: FAIL')?.findings).toEqual([
      { file: undefined, lines: ['- Flat', '', 'VERDICT: FAIL'] },
    ]);
  });

  it.each([
    { name: 'an empty section', context: '## heat.md\n\n## Findings\n\n## Summary\n\nBurns.' },
    { name: 'no section', context: '## heat.md\n\nBurns.' },
    { name: 'command output', context: 'error: 2 tests failed' },
  ])('has no excerpt for $name', ({ context }) => {
    expect(reasonFor(context)?.findings).toEqual([]);
  });

  it('does not split at a heading that is no output of the stage', () => {
    const context = '## heat.md\n\n## plan.md\n\nOld.\n\n## Findings\n\n- Burns';

    expect(reasonFor(context)?.findings).toEqual([{ file: 'heat.md', lines: ['- Burns'] }]);
  });

  it('reads the failure of a stage the workflow no longer has', () => {
    expect(reasonFor('## Findings\n\n- Burns', { stage: 'smell' })).toEqual({
      stage: 'smell',
      reason: 'heat verdict FAIL',
      findings: [{ file: undefined, lines: ['- Burns'] }],
    });
  });
});
