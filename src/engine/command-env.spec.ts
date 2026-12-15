import { describe, expect, it } from 'vitest';

import { FactoryPaths } from '../paths/factory-paths.js';
import { EngineFixtures } from '../testing/engine-fixtures.js';
import { buildCommandEnv, upperSnake } from './command-env.js';

describe('upperSnake', () => {
  const cases: Array<[string, string]> = [
    ['deploy', 'DEPLOY'],
    ['deployTarget', 'DEPLOY_TARGET'],
    ['slack-channel', 'SLACK_CHANNEL'],
    ['api.v2Key', 'API_V2_KEY'],
    ['ALREADY_UPPER', 'ALREADY_UPPER'],
    ['-edge-', 'EDGE'],
  ];

  it.each(cases)('%s -> %s', (key, expected) => {
    expect(upperSnake(key)).toBe(expected);
  });
});

describe('buildCommandEnv', () => {
  it('exports task facts as absolute paths and each var as FAC_VAR_*', () => {
    const paths = new FactoryPaths('/repo');
    const task = EngineFixtures.task();
    const workflow = EngineFixtures.standardWorkflow();

    const env = buildCommandEnv({ task, workflow, paths });

    expect(env).toEqual({
      FAC_TASK_ID: 'T-001',
      FAC_TASK_TITLE: 'Add login',
      FAC_TASK_DIR: '/repo/.factory/tasks/T-001',
      FAC_BRANCH: 'factory/T-001-add-login',
      FAC_BASE_BRANCH: 'main',
      FAC_BASE_REF: 'abc123',
      FAC_WORKTREE: '/repo/.factory/worktrees/T-001',
      FAC_REPO_ROOT: '/repo',
      FAC_VAR_DEPLOY: 'echo hi',
      FAC_VAR_DEPLOY_TARGET: 'prod',
      FAC_VAR_SLACK_CHANNEL: '#ops',
    });
  });

  it('uses the workflow base branch', () => {
    const workflow = EngineFixtures.workflow({
      baseBranch: 'trunk',
      stages: [{ name: 'only', description: 'Only', run: 'true' }],
    });

    const env = buildCommandEnv({ task: EngineFixtures.task(), workflow, paths: new FactoryPaths('/r') });

    expect(env.FAC_BASE_BRANCH).toBe('trunk');
    expect(Object.keys(env).filter((key) => key.startsWith('FAC_VAR_'))).toEqual([]);
  });
});
