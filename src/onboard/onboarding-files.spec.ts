import { describe, expect, it } from 'vitest';

import { OnboardingProposalSchema } from './onboarding-files.js';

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
      OnboardingProposalSchema.parse({ ...VALID, setup: null, deploy: { kind: 'remove-stage' }, designStage: 'remove' }),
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
