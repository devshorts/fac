import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { CheckTrials, OnboardingProposal } from './onboarding-files.js';

import { initFactory } from '../config/init.js';
import { loadFactoryConfig } from '../config/loader.js';
import { FactoryPaths } from '../paths/factory-paths.js';
import { FileTaskStore } from '../tasks/file-task-store.js';
import { CountingIdEnv } from '../testing/counting-id-env.js';
import { OnboardingApplier } from './onboarding-applier.js';

const TASK = 'T-001';

const PROPOSAL: OnboardingProposal = {
  baseBranch: 'main',
  setup: 'pnpm install',
  check: 'pnpm check',
  deploy: { kind: 'command', run: './scripts/deploy.sh' },
  designStage: 'keep',
};

const PASSING_TRIALS: CheckTrials = {
  setup: { command: 'pnpm install', passed: true, durationMs: 1000, reason: 'exit code 0' },
  checks: [{ name: 'check', command: 'pnpm check', passed: true, durationMs: 2000, reason: 'exit code 0' }],
};

/** An initialized .factory plus one task folder the applier reads from. */
class ApplierFixture {
  readonly applier: OnboardingApplier;
  readonly paths: FactoryPaths;

  constructor(readonly root: string) {
    this.paths = new FactoryPaths(root);
    initFactory(this.paths, { force: false });
    fs.mkdirSync(this.paths.taskDir(TASK), { recursive: true });
    const store = new FileTaskStore(this.paths, new CountingIdEnv());
    const personaNames = new Set(loadFactoryConfig(this.paths).personas.keys());
    this.applier = new OnboardingApplier({ paths: this.paths, store, personaNames });
  }

  factoryYaml(): string {
    return fs.readFileSync(this.paths.workflowFile, 'utf8');
  }

  live(relative: string): string | undefined {
    const file = path.join(this.paths.factoryDir, relative);

    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined;
  }

  /** Writes proposal.json and, unless given, a check-trials.json in which every check passed. */
  writeProposal(proposal: unknown, trials: unknown = PASSING_TRIALS): void {
    this.writeTaskFile('proposal.json', JSON.stringify(proposal));
    this.writeTrials(trials);
  }

  writeTaskFile(relative: string, content: string): void {
    const file = path.join(this.paths.taskDir(TASK), relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }

  writeTrials(trials: unknown): void {
    this.writeTaskFile('check-trials.json', JSON.stringify(trials));
  }
}

describe('OnboardingApplier', () => {
  let fixture: ApplierFixture;

  beforeEach(() => {
    fixture = new ApplierFixture(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fac-applier-'))));
  });

  afterEach(() => {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  });

  it('copies the drafts into .factory and applies the proposal to factory.yaml', () => {
    fixture.writeProposal(PROPOSAL);
    fixture.writeTaskFile('drafts/context/repo.md', '# repo facts\n');
    fixture.writeTaskFile('drafts/personas/builder.local.md', 'Run pnpm check.\n');

    const outcome = fixture.applier.apply(TASK);

    expect(outcome).toEqual({
      kind: 'applied',
      written: ['.factory/context/repo.md', '.factory/personas/builder.local.md', '.factory/factory.yaml'],
    });

    expect(fixture.live('context/repo.md')).toBe('# repo facts\n');
    expect(fixture.live('personas/builder.local.md')).toBe('Run pnpm check.\n');

    expect(loadFactoryConfig(fixture.paths).workflow).toMatchObject({
      setup: 'pnpm install',
      vars: { check: 'pnpm check', deploy: './scripts/deploy.sh' },
    });
  });

  it('rejects a missing proposal.json', () => {
    expect(fixture.applier.apply(TASK)).toEqual({
      kind: 'rejected',
      reason: 'Cannot apply: proposal.json is missing from the task folder.',
    });
  });

  it.each([
    ['not JSON', '{', /^Cannot apply: proposal.json is invalid: invalid JSON: /],
    [
      'a bad value',
      JSON.stringify({ ...PROPOSAL, designStage: 'maybe' }),
      /^Cannot apply: proposal.json is invalid: designStage: /,
    ],
  ])('rejects a proposal.json that is %s', (_case, content, reason) => {
    fixture.writeTaskFile('proposal.json', content);

    const outcome = fixture.applier.apply(TASK);

    expect(outcome.kind).toBe('rejected');
    expect(outcome.kind === 'rejected' ? outcome.reason : '').toMatch(reason);
  });

  it('rejects a missing check-trials.json', () => {
    fixture.writeTaskFile('proposal.json', JSON.stringify(PROPOSAL));

    expect(fixture.applier.apply(TASK)).toEqual({
      kind: 'rejected',
      reason: 'Cannot apply: check-trials.json is missing from the task folder.',
    });
  });

  it('rejects an invalid check-trials.json', () => {
    fixture.writeProposal(PROPOSAL, { setup: null });

    const outcome = fixture.applier.apply(TASK);

    expect(outcome.kind === 'rejected' ? outcome.reason : '').toMatch(
      /^Cannot apply: check-trials.json is invalid: checks: /
    );
  });

  it('writes nothing when the proposal check includes a command that failed its trial', () => {
    const before = fixture.factoryYaml();

    const failed = {
      name: 'lint',
      command: 'pnpm lint',
      passed: false,
      durationMs: 900,
      reason: 'exit code 1: 3 problems',
    };

    fixture.writeProposal(
      { ...PROPOSAL, check: 'pnpm check && pnpm lint' },
      { ...PASSING_TRIALS, checks: [...PASSING_TRIALS.checks, failed] }
    );

    fixture.writeTaskFile('drafts/context/repo.md', 'facts');

    const outcome = fixture.applier.apply(TASK);

    expect(outcome).toEqual({
      kind: 'rejected',
      reason: 'Cannot apply: proposal.json check includes failed trial "lint" (pnpm lint): exit code 1: 3 problems.',
    });

    expect(fixture.factoryYaml()).toBe(before);
    expect(fixture.live('context/repo.md')).toBeUndefined();
  });

  it('writes nothing when a draft is not allowed', () => {
    const before = fixture.factoryYaml();
    fixture.writeProposal(PROPOSAL);
    fixture.writeTaskFile('drafts/context/repo.md', 'facts');
    fixture.writeTaskFile('drafts/personas/nobody.local.md', 'who?');

    const outcome = fixture.applier.apply(TASK);

    expect(outcome).toEqual({
      kind: 'rejected',
      reason: 'Cannot apply: drafts/ holds files fac does not write: personas/nobody.local.md.',
    });

    expect(fixture.factoryYaml()).toBe(before);
    expect(fixture.live('context/repo.md')).toBeUndefined();
  });

  it('writes nothing when the new factory.yaml would be invalid', () => {
    const before = fixture.factoryYaml();
    fixture.writeProposal({ ...PROPOSAL, check: 'pnpm test | tee log' });
    fixture.writeTaskFile('drafts/context/repo.md', 'facts');

    const outcome = fixture.applier.apply(TASK);

    expect(outcome.kind === 'rejected' ? outcome.reason : '').toMatch(
      /^Cannot apply: the new factory.yaml is invalid: vars.check: .*\. factory.yaml is unchanged\.$/
    );

    expect(fixture.factoryYaml()).toBe(before);
    expect(fixture.live('context/repo.md')).toBeUndefined();
  });

  it('tells the person to fix a factory.yaml that does not parse, then resume', () => {
    fs.writeFileSync(fixture.paths.workflowFile, 'stages: [\n');
    fixture.writeProposal(PROPOSAL);

    const outcome = fixture.applier.apply(TASK);

    expect(outcome.kind === 'rejected' ? outcome.reason : '').toMatch(
      /^Cannot apply: factory.yaml does not parse: .*\. Fix it, then run `fac resume T-001`\.$/
    );
  });
});
