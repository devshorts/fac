import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import type { Gate } from './schema.js';

import { ShippedConfig } from '../testing/shipped-config.js';
import { packageDefaultsDir } from './init.js';

const SHIPPED_GATES: Record<string, Gate> = {
  intake: 'auto',
  plan: 'if-needed',
  'plan-review': 'auto',
  synthesize: 'if-needed',
  design: 'if-needed',
  build: 'auto',
  structure: 'auto',
  review: 'auto',
  pr: 'auto',
  ci: 'human',
  merge: 'auto',
  deploy: 'auto',
  cleanup: 'auto',
};

function shippedFactoryYaml(): string {
  return fs.readFileSync(path.join(packageDefaultsDir(), 'factory.yaml'), 'utf8');
}

describe('shipped workflow', () => {
  it('loads the shipped defaults with a description on every stage and persona', () => {
    const config = ShippedConfig.load();

    expect(config.workflow.stages.map(stage => stage.name)).toEqual([
      'intake',
      'plan',
      'plan-review',
      'synthesize',
      'design',
      'build',
      'structure',
      'review',
      'pr',
      'ci',
      'merge',
      'deploy',
      'cleanup',
    ]);

    expect([...config.personas.keys()].sort()).toEqual([
      'builder',
      'ci-shepherd',
      'copy-pass',
      'designer',
      'intake',
      'onboarder',
      'plan-critic',
      'planner',
      'reviewer',
      'structure-reviewer',
      'synthesizer',
    ]);

    for (const described of [...config.workflow.stages, ...config.personas.values()]) {
      expect(described.description.trim().length).toBeGreaterThan(10);
    }
    expect(config.workflow.vars.deploy).toContain('Set vars.deploy');
    expect(config.workflow.vars.check).toBe('');
    expect(config.workflow.setup).toBeUndefined();
    expect(config.contextDocs).toEqual([]);
  });

  it('declares followups.md in no persona, so a review without medium findings passes', () => {
    const writers = [...ShippedConfig.load().personas.values()].filter(persona =>
      persona.writes.includes('followups.md')
    );

    expect(writers).toEqual([]);
  });

  it('declares stage sizes in the shipped workflow', () => {
    const { stages } = ShippedConfig.load().workflow;

    const sized = Object.fromEntries(stages.map(stage => [stage.name, stage.sizes]));

    expect(sized).toEqual({
      intake: undefined,
      plan: ['medium', 'large'],
      'plan-review': ['large'],
      synthesize: ['large'],
      design: ['large'],
      build: undefined,
      structure: ['medium', 'large'],
      review: undefined,
      pr: undefined,
      ci: undefined,
      merge: undefined,
      deploy: undefined,
      cleanup: undefined,
    });

    expect(stages.find(stage => stage.name === 'plan')?.gate).toBe('if-needed');

    expect(stages.find(stage => stage.name === 'synthesize')?.skipUnless).toEqual({
      stage: 'plan-review',
      signal: 'FINDINGS',
    });
  });

  it('ships structure and review stages after build that each fail back to build once', () => {
    const { stages } = ShippedConfig.load().workflow;
    const indexOf = (name: string) => stages.findIndex(stage => stage.name === name);

    expect(indexOf('structure')).toBe(indexOf('build') + 1);
    expect(indexOf('structure')).toBe(indexOf('review') - 1);
    expect(stages[indexOf('structure')]).toMatchObject({ persona: 'structure-reviewer', onFail: 'build', maxLoops: 1 });
    expect(stages[indexOf('review')]).toMatchObject({ persona: 'reviewer', onFail: 'build', maxLoops: 1 });
  });

  it('ships maxCycles 2 and claude agents without extensions', () => {
    expect(ShippedConfig.load().workflow).toMatchObject({ maxCycles: 2, claudeExtensions: false });
  });

  it('ships a pr stage that builds the body with fac pr-body', () => {
    const { run } = ShippedConfig.commandStage(ShippedConfig.load(), 'pr');

    expect(run).toContain('pr-body "$FAC_TASK_ID"');
    expect(run).toContain('--body-file "$body"');
    expect(run).not.toContain('plan.md');
  });

  it('ships a ci gateNote naming the PR and base branch', () => {
    const ci = ShippedConfig.load().workflow.stages.find(stage => stage.name === 'ci');

    expect(ci?.gateNote).toContain('${FAC_PR_NUMBER}');
    expect(ci?.gateNote).toContain('${FAC_BASE_BRANCH}');
  });

  it('ships pr and merge stages that fail back to build', () => {
    const { stages } = ShippedConfig.load().workflow;

    expect(stages.find(stage => stage.name === 'pr')).toMatchObject({ onFail: 'build', maxLoops: 1, conflictLoops: 2 });

    expect(stages.find(stage => stage.name === 'merge')).toMatchObject({
      onFail: 'build',
      maxLoops: 1,
      conflictLoops: 2,
    });
  });

  it('ships a pr stage that rebases onto the base branch before pushing', () => {
    const { run } = ShippedConfig.commandStage(ShippedConfig.load(), 'pr');

    const fetchAt = run.indexOf('git fetch origin "$FAC_BASE_BRANCH"');
    const rebaseAt = run.indexOf('git rebase "origin/$FAC_BASE_BRANCH"');
    const pushAt = run.indexOf('git -- push --force-with-lease');
    expect(fetchAt).toBeGreaterThanOrEqual(0);
    expect(rebaseAt).toBeGreaterThan(fetchAt);
    expect(pushAt).toBeGreaterThan(rebaseAt);
  });

  it('ships a workflow that waits for a person between green CI and merge', () => {
    const { stages } = ShippedConfig.load().workflow;
    const gates = Object.fromEntries(stages.map(stage => [stage.name, stage.gate]));
    const ciIndex = stages.findIndex(stage => stage.name === 'ci');
    const mergeIndex = stages.findIndex(stage => stage.name === 'merge');
    const rawWorkflow = shippedFactoryYaml();

    expect(gates).toEqual(SHIPPED_GATES);
    expect(mergeIndex).toBe(ciIndex + 1);
    expect(rawWorkflow).toContain("To merge automatically, set the ci stage's gate to `auto`");
  });

  it('documents vars.check in the shipped factory.yaml', () => {
    const text = shippedFactoryYaml();

    expect(text).toMatch(/#[^\n]*check command[^\n]*\n(\s*#[^\n]*\n)*\s*check: ''/);
  });

  it('documents gateNote in the shipped factory.yaml', () => {
    const text = shippedFactoryYaml();
    const header = text.slice(0, text.search(/^[^#\s]/m));

    expect(header).toContain('gateNote');
    expect(header).toContain('FAC_PR_NUMBER');
  });

  it('documents maxParallel in the shipped factory.yaml', () => {
    const text = shippedFactoryYaml();

    expect(text).toContain(
      '# maxParallel: how many agents may work at once; fac starts queued tasks up to this cap (default 3).'
    );

    expect(text).toMatch(/^maxParallel: [1-9]\d*$/m);
  });

  it('ships maxParallel 3', () => {
    expect(ShippedConfig.load().workflow.maxParallel).toBe(3);
  });
});
