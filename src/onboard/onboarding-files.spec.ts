import { describe, expect, it } from 'vitest';

import {
  CandidatesSchema,
  type CheckTrial,
  type CheckTrials,
  failedTrialsIn,
  OnboardingProposalSchema,
} from './onboarding-files.js';

const VALID = {
  baseBranch: 'main',
  setup: 'pnpm install --frozen-lockfile',
  check: 'pnpm check',
  deploy: { kind: 'command', run: './scripts/deploy.sh' },
  designStage: 'keep',
};

describe('OnboardingProposalSchema', () => {
  it('accepts a full proposal and a proposal that removes setup and the deploy stage', () => {
    expect(OnboardingProposalSchema.parse(VALID)).toEqual(VALID);

    expect(
      OnboardingProposalSchema.parse({ ...VALID, setup: null, deploy: { kind: 'remove-stage' }, designStage: 'remove' })
    ).toMatchObject({ setup: null, deploy: { kind: 'remove-stage' } });
  });

  it.each([
    ['baseBranch', { ...VALID, baseBranch: '  ' }],
    ['setup', { ...VALID, setup: ' \n' }],
    ['deploy.run', { ...VALID, deploy: { kind: 'command', run: '   ' } }],
  ])('rejects a whitespace-only %s', (_field, proposal) => {
    expect(OnboardingProposalSchema.safeParse(proposal).success).toBe(false);
  });

  it('trims check and allows it empty', () => {
    expect(OnboardingProposalSchema.parse({ ...VALID, check: '  pnpm check  ' }).check).toBe('pnpm check');
    expect(OnboardingProposalSchema.parse({ ...VALID, check: '   ' }).check).toBe('');
  });

  it('rejects unknown keys', () => {
    expect(OnboardingProposalSchema.safeParse({ ...VALID, extra: true }).success).toBe(false);
  });
});

describe('CandidatesSchema', () => {
  it('accepts a setup and named checks, and a null setup', () => {
    const candidates = { setup: 'pnpm install', checks: [{ name: 'check', command: 'pnpm check' }] };

    expect(CandidatesSchema.parse(candidates)).toEqual(candidates);
    expect(CandidatesSchema.parse({ setup: null, checks: [] })).toEqual({ setup: null, checks: [] });
  });

  it('rejects a blank command', () => {
    expect(CandidatesSchema.safeParse({ setup: null, checks: [{ name: 'x', command: '  ' }] }).success).toBe(false);
  });
});

describe('failedTrialsIn', () => {
  const trial = (name: string, command: string, passed: boolean): CheckTrial => ({
    name,
    command,
    passed,
    durationMs: 0,
    reason: passed ? 'exit code 0' : 'exit code 1: boom',
  });

  const trials: CheckTrials = {
    setup: null,
    checks: [trial('lint', 'pnpm lint', false), trial('test', 'pnpm test', true), trial('piped', 'a | b', false)],
  };

  it('names a failed trial whose command is part of the check', () => {
    expect(failedTrialsIn('pnpm test && pnpm lint', trials).map(failed => failed.name)).toEqual(['lint']);
  });

  it('ignores passing trials and an empty check', () => {
    expect(failedTrialsIn('pnpm test', trials)).toEqual([]);
    expect(failedTrialsIn('', trials)).toEqual([]);
  });

  it('matches an unparseable command by its trimmed text', () => {
    expect(failedTrialsIn(' a | b ', trials).map(failed => failed.name)).toEqual(['piped']);
  });
});
