import { describe, expect, it } from 'vitest';

import { buildCommandEnv } from '../../engine/driver/stage/command-env.js';
import { FactoryPaths } from '../../paths/factory-paths.js';
import { EngineFixtures } from '../../testing/engine-fixtures.js';
import { gateNotePlaceholders, renderGateNote, unknownGateNotePlaceholders, usesPrNumber } from './gate-note.js';

const paths = new FactoryPaths('/repo');

const env = buildCommandEnv({
  task: EngineFixtures.task(),
  workflow: EngineFixtures.standardWorkflow(),
  paths,
  cliArgv: ['fac'],
});

describe('renderGateNote', () => {
  const cases: Array<[string, number | undefined, string]> = [
    ['Ship ${FAC_TASK_ID}', undefined, 'Ship T-001'],
    ['Deploys ${FAC_BASE_BRANCH}.', undefined, 'Deploys main.'],
    ['Target ${FAC_VAR_DEPLOY_TARGET}', undefined, 'Target prod'],
    ['PR #${FAC_PR_NUMBER}', 12, 'PR #12'],
    ['PR #${FAC_PR_NUMBER}', undefined, 'PR #?'],
    ['Plain text, no placeholders.', undefined, 'Plain text, no placeholders.'],
    ['Bare $FAC_TASK_ID stays', undefined, 'Bare $FAC_TASK_ID stays'],
    ['Unknown ${FAC_NOPE} and ${HOME} stay', undefined, 'Unknown ${FAC_NOPE} and ${HOME} stay'],
    ['${FAC_TASK_ID} and ${FAC_TASK_ID}', undefined, 'T-001 and T-001'],
  ];

  it.each(cases)('%s (pr %s) -> %s', (template, prNumber, expected) => {
    expect(renderGateNote(template, { env, prNumber })).toBe(expected);
  });

  it('keeps a substituted multiline value on one line', () => {
    const task = EngineFixtures.task({ title: 'Fix\r\n  login\nnow' });
    const titled = buildCommandEnv({ task, workflow: EngineFixtures.standardWorkflow(), paths, cliArgv: ['fac'] });

    expect(renderGateNote('Task: ${FAC_TASK_TITLE}', { env: titled, prNumber: undefined })).toBe('Task: Fix login now');
  });
});

describe('gateNotePlaceholders', () => {
  it('lists distinct braced FAC_ names in first-appearance order', () => {
    expect(gateNotePlaceholders('${FAC_B} $FAC_X ${FAC_A} ${FAC_B} ${OTHER}')).toEqual(['FAC_B', 'FAC_A']);
  });

  it('is empty for plain text', () => {
    expect(gateNotePlaceholders('no placeholders')).toEqual([]);
  });
});

describe('unknownGateNotePlaceholders', () => {
  it('accepts built-ins, the PR number and declared vars', () => {
    const template = '${FAC_TASK_ID} ${FAC_REPO_ROOT} ${FAC_PR_NUMBER} ${FAC_VAR_DEPLOY_TARGET}';

    expect(unknownGateNotePlaceholders(template, { deployTarget: 'prod' })).toEqual([]);
  });

  it('reports names that are not built-in and not declared vars', () => {
    expect(unknownGateNotePlaceholders('${FAC_NOPE} ${FAC_VAR_CHECK}', {})).toEqual(['FAC_NOPE', 'FAC_VAR_CHECK']);
  });
});

describe('usesPrNumber', () => {
  it('is true only for the braced PR number placeholder', () => {
    expect(usesPrNumber('PR #${FAC_PR_NUMBER}')).toBe(true);
    expect(usesPrNumber('PR #$FAC_PR_NUMBER')).toBe(false);
  });
});
