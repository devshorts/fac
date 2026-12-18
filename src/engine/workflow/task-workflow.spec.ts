import { describe, expect, it } from 'vitest';

import { isPersonaStage } from '../../config/schema.js';
import { EngineFixtures } from '../../testing/engine-fixtures.js';
import { ShippedConfig } from '../../testing/shipped-config.js';
import { configForTask, onboardWorkflow, PROPOSE_STAGE, SCAN_STAGE } from './task-workflow.js';

describe('onboardWorkflow', () => {
  it('lists scan, trial-checks, propose, apply and cleanup; scan is auto and propose waits for a human', () => {
    const workflow = onboardWorkflow(EngineFixtures.standardWorkflow());

    expect(workflow.stages.map(stage => [stage.name, stage.gate])).toEqual([
      [SCAN_STAGE, 'auto'],
      ['trial-checks', 'auto'],
      [PROPOSE_STAGE, 'human'],
      ['apply', 'auto'],
      ['cleanup', 'auto'],
    ]);

    expect(workflow.stages[0]).toMatchObject({ persona: 'onboarder', writes: ['scan.md', 'candidates.json'] });
    expect(workflow.stages[1]).toMatchObject({ action: 'trial-checks' });

    expect(workflow.stages[2]).toMatchObject({
      persona: 'onboarder',
      reads: ['brief.md', 'scan.md', 'candidates.json', 'check-trials.json'],
      writes: ['proposal.json', 'onboarding.md'],
    });

    expect(workflow.stages[3]).toMatchObject({ action: 'apply-onboarding' });
    expect(workflow.stages[4]).toMatchObject({ action: 'cleanup' });
  });

  it('keeps the branch settings, TUI settings and limits of the repo workflow and drops its setup and vars', () => {
    const base = EngineFixtures.workflow({
      baseBranch: 'trunk',
      branchPrefix: 'fac/',
      claudeFullMode: 'bypassPermissions',
      setup: 'pnpm install',
      vars: { check: 'pnpm check' },
      tui: { mouse: false, powerline: true },
      limits: { run: { maxMinutes: 60 }, task: { maxCostUsd: 50 } },
      stages: [{ name: 'build', description: 'Build', persona: 'builder' }],
    });

    const workflow = onboardWorkflow(base);

    expect(workflow).toMatchObject({
      baseBranch: 'trunk',
      branchPrefix: 'fac/',
      claudeFullMode: 'bypassPermissions',
      vars: {},
      tui: { mouse: false, powerline: true },
      limits: { run: { maxMinutes: 60 }, task: { maxCostUsd: 50 } },
    });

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

    expect(onboard.workflow.stages.map(stage => stage.name)).toEqual([
      SCAN_STAGE,
      'trial-checks',
      PROPOSE_STAGE,
      'apply',
      'cleanup',
    ]);

    expect(onboard.workflow.stages.filter(isPersonaStage).map(stage => stage.persona)).toEqual([
      'onboarder',
      'onboarder',
    ]);

    expect(onboard.personas).toBe(config.personas);
  });
});
