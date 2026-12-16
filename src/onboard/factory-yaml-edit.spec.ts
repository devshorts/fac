import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';

import type { OnboardingProposal } from './onboarding-files.js';

import { packageDefaultsDir } from '../config/init.js';
import { WorkflowSchema } from '../config/schema.js';
import { FactoryError } from '../engine/errors.js';
import { applyProposalToFactoryYaml } from './factory-yaml-edit.js';

const SHIPPED = fs.readFileSync(path.join(packageDefaultsDir(), 'factory.yaml'), 'utf8');

const PROPOSAL: OnboardingProposal = {
  baseBranch: 'trunk',
  setup: 'pnpm install --frozen-lockfile',
  check: 'pnpm check && pnpm build',
  deploy: { kind: 'command', run: './scripts/deploy.sh' },
  designStage: 'keep',
};

const MINIMAL = `stages:
  - name: build
    description: Build
    persona: builder
  - name: deploy
    description: Deploy
    run: echo deploy
`;

function parsed(text: string): Record<string, unknown> {
  return YAML.parse(text) as Record<string, unknown>;
}

function stageNames(text: string): string[] {
  return WorkflowSchema.parse(parsed(text)).stages.map(stage => stage.name);
}

function commentLines(text: string): string[] {
  return text
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.startsWith('#'));
}

describe('applyProposalToFactoryYaml', () => {
  it('sets baseBranch, setup, vars.check and vars.deploy on the shipped factory.yaml and keeps every comment', () => {
    const edited = applyProposalToFactoryYaml(SHIPPED, PROPOSAL);

    const workflow = WorkflowSchema.parse(parsed(edited));

    expect(workflow).toMatchObject({
      baseBranch: 'trunk',
      setup: 'pnpm install --frozen-lockfile',
      vars: { check: 'pnpm check && pnpm build', deploy: './scripts/deploy.sh' },
    });

    for (const line of commentLines(SHIPPED)) {
      expect(edited).toContain(line);
    }
    expect(stageNames(edited)).toEqual(stageNames(SHIPPED));
  });

  it('keeps the long stage descriptions on one line', () => {
    const edited = applyProposalToFactoryYaml(SHIPPED, PROPOSAL);

    expect(edited).toContain(
      'description: Turn the raw request in brief.md into a structured brief with scope and acceptance criteria\n'
    );
  });

  it('updates setup in place and deletes it on null', () => {
    const withSetup = `baseBranch: main\nsetup: npm ci # install\n${MINIMAL}`;

    const updated = applyProposalToFactoryYaml(withSetup, PROPOSAL);
    const removed = applyProposalToFactoryYaml(withSetup, { ...PROPOSAL, setup: null });

    expect(updated.indexOf('setup:')).toBeLessThan(updated.indexOf('stages:'));
    expect(parsed(updated).setup).toBe('pnpm install --frozen-lockfile');
    expect(updated).toContain('# install');
    expect(parsed(removed)).not.toHaveProperty('setup');
  });

  it('inserts baseBranch first, then setup and vars before stages, when the file has none of them', () => {
    const edited = applyProposalToFactoryYaml(MINIMAL, PROPOSAL);

    expect(Object.keys(parsed(edited))).toEqual(['baseBranch', 'setup', 'vars', 'stages']);
  });

  it('inserts setup after branchPrefix when the file has one', () => {
    const edited = applyProposalToFactoryYaml(
      `baseBranch: main\nbranchPrefix: fac/\nclaudeFullMode: auto\n${MINIMAL}`,
      PROPOSAL
    );

    expect(Object.keys(parsed(edited))).toEqual([
      'baseBranch',
      'branchPrefix',
      'setup',
      'claudeFullMode',
      'vars',
      'stages',
    ]);
  });

  it('removes the deploy stage and keeps vars.deploy for remove-stage', () => {
    const edited = applyProposalToFactoryYaml(SHIPPED, { ...PROPOSAL, deploy: { kind: 'remove-stage' } });

    expect(stageNames(edited)).toEqual(stageNames(SHIPPED).filter(name => name !== 'deploy'));
    expect(WorkflowSchema.parse(parsed(edited)).vars.deploy).toContain('Set vars.deploy');
  });

  it('removes the design stage', () => {
    const edited = applyProposalToFactoryYaml(SHIPPED, { ...PROPOSAL, designStage: 'remove' });

    expect(stageNames(edited)).toEqual(stageNames(SHIPPED).filter(name => name !== 'design'));
  });

  it('removes nothing when the stage is absent', () => {
    const noDeploy = 'stages:\n  - name: build\n    description: Build\n    persona: builder\n';

    const edited = applyProposalToFactoryYaml(noDeploy, {
      ...PROPOSAL,
      deploy: { kind: 'remove-stage' },
      designStage: 'remove',
    });

    expect(stageNames(edited)).toEqual(['build']);
  });

  it('keeps the comment above a removed stage', () => {
    const commented =
      'stages:\n  - name: build\n    description: Build\n    persona: builder\n  # ship it\n  - name: deploy\n    description: Deploy\n    run: echo deploy\n';

    const edited = applyProposalToFactoryYaml(commented, { ...PROPOSAL, deploy: { kind: 'remove-stage' } });

    expect(edited).toContain('# ship it');
    expect(stageNames(edited)).toEqual(['build']);
  });

  it('throws when a removed stage is still the onFail target of a later stage', () => {
    const looped =
      'stages:\n  - name: design\n    description: Design\n    persona: designer\n  - name: build\n    description: Build\n    persona: builder\n    onFail: design\n';

    expect(() => applyProposalToFactoryYaml(looped, { ...PROPOSAL, designStage: 'remove' })).toThrow(
      /the new factory.yaml is invalid: stages.0.onFail/
    );
  });

  it('throws when the check is not a plain command list', () => {
    expect(() => applyProposalToFactoryYaml(MINIMAL, { ...PROPOSAL, check: 'pnpm test | tee out.log' })).toThrow(
      /the new factory.yaml is invalid: vars.check/
    );
  });

  it('throws FactoryError on YAML syntax errors and on a root that is not a map', () => {
    expect(() => applyProposalToFactoryYaml('stages: [\n', PROPOSAL)).toThrow(FactoryError);
    expect(() => applyProposalToFactoryYaml('stages: [\n', PROPOSAL)).toThrow(/factory.yaml does not parse/);
    expect(() => applyProposalToFactoryYaml('- a\n- b\n', PROPOSAL)).toThrow(/factory.yaml does not parse/);
  });
});
