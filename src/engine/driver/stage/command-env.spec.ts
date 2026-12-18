import { describe, expect, it } from 'vitest';

import { FactoryPaths } from '../../../paths/factory-paths.js';
import { EngineFixtures } from '../../../testing/engine-fixtures.js';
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
      FAC_BRANCH_MOVED: '',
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

  it('says when fac moved the branch', () => {
    const env = buildCommandEnv({
      task: EngineFixtures.task({ branchMoved: true }),
      workflow: EngineFixtures.standardWorkflow(),
      paths: new FactoryPaths('/r'),
      cliArgv: ['fac'],
    });

    expect(env.FAC_BRANCH_MOVED).toBe('true');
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

  describe('FAC_VAR_CHECK of a task with scopes', () => {
    const CHECK_SCOPES = "'/bin/node' '/opt/cli.js' check-scopes T-001";

    function env(vars: Record<string, string>, hasScopes?: boolean): Record<string, string> {
      return buildCommandEnv({
        task: EngineFixtures.task(),
        workflow: { ...EngineFixtures.standardWorkflow(), vars },
        paths: new FactoryPaths('/r'),
        cliArgv: ['/bin/node', '/opt/cli.js'],
        hasScopes,
      });
    }

    it('adds the scope checks after vars.check', () => {
      expect(env({ check: 'make check' }, true).FAC_VAR_CHECK).toBe(`make check && ${CHECK_SCOPES}`);
    });

    it.each<{ vars: Record<string, string> }>([{ vars: {} }, { vars: { check: ' ' } }])(
      'runs the scope checks alone with $vars',
      ({ vars }) => {
        expect(env(vars, true).FAC_VAR_CHECK).toBe(CHECK_SCOPES);
      }
    );

    it('leaves FAC_VAR_CHECK alone without scopes', () => {
      expect(env({ check: 'make check' }).FAC_VAR_CHECK).toBe('make check');
      expect(env({}, false)).not.toHaveProperty('FAC_VAR_CHECK');
    });
  });
});
