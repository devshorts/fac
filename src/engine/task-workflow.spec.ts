import { describe, expect, it } from 'vitest';

import { EngineFixtures } from '../testing/engine-fixtures.js';
import { ShippedConfig } from '../testing/shipped-config.js';
import { ONBOARD_STAGE, configForTask, onboardWorkflow } from './task-workflow.js';

describe('onboardWorkflow', () => {
  it('runs the onboarder at a human gate, then applies, then cleans up', () => {
    const workflow = onboardWorkflow(EngineFixtures.standardWorkflow());

    expect(workflow.stages.map((stage) => [stage.name, stage.gate])).toEqual([
      [ONBOARD_STAGE, 'human'],
      ['apply', 'auto'],
      ['cleanup', 'auto'],
    ]);
    expect(workflow.stages[0]).toMatchObject({ persona: 'onboarder' });
    expect(workflow.stages[1]).toMatchObject({ action: 'apply-onboarding' });
    expect(workflow.stages[2]).toMatchObject({ action: 'cleanup' });
  });

  it('keeps the branch settings of the repo workflow and drops its setup and vars', () => {
    const base = EngineFixtures.workflow({
      baseBranch: 'trunk',
      branchPrefix: 'fac/',
      claudeFullMode: 'bypassPermissions',
      setup: 'pnpm install',
      vars: { check: 'pnpm check' },
      stages: [{ name: 'build', description: 'Build', persona: 'builder' }],
    });

    const workflow = onboardWorkflow(base);

    expect(workflow).toMatchObject({ baseBranch: 'trunk', branchPrefix: 'fac/', claudeFullMode: 'bypassPermissions', vars: {} });
    expect(workflow.setup).toBeUndefined();
  });
});

describe('configForTask', () => {
  it('keeps the repo workflow for a change task', () => {
    const config = ShippedConfig.load();

    expect(configForTask(config, { kind: 'change' })).toBe(config);
  });

  it('swaps in the onboarding workflow for an onboard task and keeps the personas', () => {
    const config = ShippedConfig.load();

    const onboard = configForTask(config, { kind: 'onboard' });

    expect(onboard.workflow.stages.map((stage) => stage.name)).toEqual([ONBOARD_STAGE, 'apply', 'cleanup']);
    expect(onboard.personas).toBe(config.personas);
  });
});
