import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import type { Gate } from '../schema.js';

import { ShippedConfig } from '../../testing/shipped-config.js';
import { packageDefaultsDir } from '../init.js';
import {
  canProposeSplit,
  conflictWaitOf,
  publishesBranch,
  runLimitsOf,
  sizeCapOf,
  waitsForDependencies,
} from '../schema.js';

const SHIPPED_GATES: Record<string, Gate> = {
  intake: 'auto',
  plan: 'if-needed',
  'plan-review': 'auto',
  synthesize: 'if-needed',
  design: 'if-needed',
  build: 'auto',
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

const MERGE_SCOPE_FUNCTIONS = [
  'holds_scopes',
  'check_scopes',
  'trial_scope_checks',
  'check_trial',
  'check_combination',
];

/** The body of each shell function of the merge stage, by name. */
function mergeFunctions(text: string): string[] {
  return MERGE_SCOPE_FUNCTIONS.map(name => {
    const start = text.indexOf(`        ${name}() {\n`);

    return start === -1 ? '' : text.slice(start, text.indexOf('\n        }\n', start));
  });
}

/** The comment above the first key. */
function shippedHeader(): string {
  const text = shippedFactoryYaml();

  return text.slice(0, text.search(/^[^#\s]/m));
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
      'review',
      'pr',
      'ci',
      'merge',
      'deploy',
      'cleanup',
    ]);

    expect([...config.personas.keys()].sort()).toEqual([
      'brief-editor',
      'builder',
      'ci-shepherd',
      'copy-pass',
      'designer',
      'intake',
      'layout-editor',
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

  it('declares no follow-ups file in writes, so a review without medium findings passes', () => {
    const writers = [...ShippedConfig.load().personas.values()].filter(persona =>
      persona.writes.some(file => file.endsWith('followups.md'))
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

  it('ships one review stage after build whose personas share one send-back', () => {
    const { stages } = ShippedConfig.load().workflow;
    const buildIndex = stages.findIndex(stage => stage.name === 'build');

    expect(stages[buildIndex + 1]).toMatchObject({
      name: 'review',
      personas: [
        { persona: 'structure-reviewer', sizes: ['medium', 'large'] },
        { persona: 'reviewer', perScope: { writes: ['review.md'] } },
      ],
      onFail: 'build',
      maxLoops: 1,
    });
  });

  it('ships an intake stage that skips when the size is set', () => {
    const intake = ShippedConfig.load().workflow.stages.find(stage => stage.name === 'intake');

    expect(intake?.skipWhen).toBe('sizeSet');
  });

  it('ships maxCycles 2 and claude agents without extensions', () => {
    expect(ShippedConfig.load().workflow).toMatchObject({ maxCycles: 2, claudeExtensions: false });
  });

  it('ships the limits commented out', () => {
    const { workflow } = ShippedConfig.load();

    expect(workflow.limits).toBeUndefined();
    expect(runLimitsOf(workflow, 'build')).toEqual({});
    expect(shippedHeader()).toContain('limits (optional)');

    expect(shippedFactoryYaml()).toContain(
      '#   run: { maxCostUsd: 10, maxMinutes: 60 }\n#   task: { maxCostUsd: 50 }\n'
    );

    expect(shippedFactoryYaml()).toContain('# limits: { maxCostUsd: 20, maxMinutes: 120 }');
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

    expect(rawWorkflow).toContain(
      "To merge automatically, set the ci stage's `gate: auto` and delete its gateByRisk line"
    );
  });

  it('holds a task for its dependencies before merge only, and documents the setting', () => {
    const waiting = ShippedConfig.load().workflow.stages.filter(waitsForDependencies);

    expect(waiting.map(stage => stage.name)).toEqual(['merge']);
    expect(shippedHeader()).toContain('waitForDependencies: true');
  });

  it('lets one task at a time into merge, after open conflict fixes, and documents the setting', () => {
    const waits = ShippedConfig.load().workflow.stages.filter(stage => conflictWaitOf(stage) !== undefined);

    expect(waits.map(stage => [stage.name, conflictWaitOf(stage)])).toEqual([['merge', { maxMinutes: 60 }]]);
    expect(shippedHeader()).toContain('waitForConflicts: true');
  });

  it('caps the planned size on the plan stage only, and documents the setting', () => {
    const capped = ShippedConfig.load().workflow.stages.filter(stage => sizeCapOf(stage) !== undefined);

    expect(capped.map(stage => [stage.name, sizeCapOf(stage)])).toEqual([
      ['plan', { file: 'plan.md', maxLines: 600, splitFiles: ['part-2.md', 'part-3.md'] }],
    ]);

    expect(shippedHeader()).toContain('sizeCap');
  });

  it('publishes the branch in the pr stage only, and documents the setting', () => {
    const publishing = ShippedConfig.load().workflow.stages.filter(publishesBranch);

    expect(publishing.map(stage => stage.name)).toEqual(['pr']);
    expect(shippedHeader()).toContain('publishesBranch: true');
  });

  it('documents FAC_BRANCH_MOVED in the shipped factory.yaml', () => {
    expect(shippedHeader()).toContain('FAC_BRANCH_MOVED');
  });

  it('documents vars.check in the shipped factory.yaml', () => {
    const text = shippedFactoryYaml();

    const comment = /#[^\n]*check command[^\n]*\n(?:\s*#[^\n]*\n)*\s*check: ''/.exec(text)?.[0];

    expect(comment).toContain('builder');
    expect(comment).toContain('once before its final commit');
  });

  it('documents skipWhen in the shipped factory.yaml', () => {
    expect(shippedHeader()).toContain('skipWhen: sizeSet');
  });

  it('documents gateNote in the shipped factory.yaml', () => {
    const header = shippedHeader();

    expect(header).toContain('gateNote');
    expect(header).toContain('FAC_PR_NUMBER');
  });

  it('lets only the plan stage propose a split, and documents the setting', () => {
    const { stages } = ShippedConfig.load().workflow;

    expect(stages.filter(canProposeSplit).map(stage => stage.name)).toEqual(['plan']);
    expect(shippedHeader()).toContain('proposesSplit: true');
    expect(shippedHeader()).toContain('fac split <id>');
  });

  it('documents briefPersona in the shipped factory.yaml', () => {
    const text = shippedFactoryYaml();
    const header = text.slice(0, text.search(/^[^#\s]/m));

    expect(header).toContain('briefPersona');
    expect(header).toContain('brief-editor');
  });

  it('documents layoutPersona in the shipped factory.yaml', () => {
    expect(shippedHeader()).toContain('layoutPersona');
    expect(shippedHeader()).toContain('layout-editor');
  });

  it('documents maxParallel in the shipped factory.yaml', () => {
    const text = shippedFactoryYaml();

    expect(text).toContain(
      '# maxParallel: how many tasks may be at work at once, each with one or more agents; fac starts queued tasks\n' +
        '# up to this cap (default 3).'
    );

    expect(text).toMatch(/^maxParallel: [1-9]\d*$/m);
  });

  it('ships maxParallel 3', () => {
    expect(ShippedConfig.load().workflow.maxParallel).toBe(3);
  });

  it('documents pruneAfterDays in the shipped factory.yaml', () => {
    expect(shippedHeader()).toContain('# pruneAfterDays (optional): how many days fac keeps a done task');
    expect(shippedFactoryYaml()).toMatch(/^# pruneAfterDays: 7$/m);
  });

  it('ships without pruneAfterDays, so fac keeps every done task', () => {
    expect(ShippedConfig.load().workflow.pruneAfterDays).toBeUndefined();
  });

  it('shares the scope logic of the merge stage with the repo config', () => {
    const shipped = shippedFactoryYaml();
    const own = fs.readFileSync(path.join(packageDefaultsDir(), '..', '.factory', 'factory.yaml'), 'utf8');

    expect(mergeFunctions(shipped).every(body => body !== '')).toBe(true);
    expect(mergeFunctions(own)).toEqual(mergeFunctions(shipped));

    for (const text of [shipped, own]) {
      expect(text).toContain('FAC_CHECK_RUNS_SCOPES');
      expect(text).not.toContain('check-scopes $FAC_TASK_ID")');
    }
  });
});
