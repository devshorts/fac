import { describe, expect, it } from 'vitest';

import { FactoryPaths } from '../paths/factory-paths.js';
import { EngineFixtures } from '../testing/engine-fixtures.js';
import { buildCommandEnv } from './command-env.js';

describe('buildCommandEnv', () => {
  it('exports task facts as absolute paths and each var as FAC_VAR_*', () => {
    const paths = new FactoryPaths('/repo');
    const task = EngineFixtures.task();
    const workflow = EngineFixtures.standardWorkflow();

    const env = buildCommandEnv({ task, workflow, paths, cliArgv: ['/usr/bin/node', '/opt/fac/dist/cli.js'] });

    expect(env).toEqual({
      FAC_TASK_ID: 'T-001',
      FAC_TASK_TITLE: 'Add login',
      FAC_TASK_DIR: '/repo/.factory/tasks/T-001',
      FAC_BRANCH: 'factory/T-001-add-login',
      FAC_BASE_BRANCH: 'main',
      FAC_BASE_REF: 'abc123',
      FAC_WORKTREE: '/repo/.factory/worktrees/T-001',
      FAC_REPO_ROOT: '/repo',
      FAC_CLI: "'/usr/bin/node' '/opt/fac/dist/cli.js'",
      FAC_SETUP: '',
      FAC_VAR_DEPLOY: 'echo hi',
      FAC_VAR_DEPLOY_TARGET: 'prod',
      FAC_VAR_SLACK_CHANNEL: '#ops',
    });
  });

  it('uses the branch below until the stack has landed', () => {
    const stack = { taskId: 'T-002', branch: 'factory/T-002-api', landed: false };
    const input = { workflow: EngineFixtures.standardWorkflow(), paths: new FactoryPaths('/r'), cliArgv: ['fac'] };

    const open = buildCommandEnv({ ...input, task: EngineFixtures.task({ stack }) });
    const landed = buildCommandEnv({ ...input, task: EngineFixtures.task({ stack: { ...stack, landed: true } }) });

    expect(open.FAC_BASE_BRANCH).toBe('factory/T-002-api');
    expect(landed.FAC_BASE_BRANCH).toBe('main');
  });

  it('uses the workflow base branch and setup command', () => {
    const workflow = EngineFixtures.workflow({
      baseBranch: 'trunk',
      setup: 'make deps',
      stages: [{ name: 'only', description: 'Only', run: 'true' }],
    });

    const env = buildCommandEnv({
      task: EngineFixtures.task(),
      workflow,
      paths: new FactoryPaths('/r'),
      cliArgv: ['fac'],
    });

    expect(env.FAC_BASE_BRANCH).toBe('trunk');
    expect(env.FAC_SETUP).toBe('make deps');
    expect(Object.keys(env).filter(key => key.startsWith('FAC_VAR_'))).toEqual([]);
  });
});
