import { z } from 'zod';

export const ONBOARDER_PERSONA = 'onboarder';

/** Task-folder names the onboarder writes and the applier reads. */
export const ONBOARDING_FILES = { summary: 'onboarding.md', proposal: 'proposal.json', drafts: 'drafts' } as const;

/** proposal.json: the factory.yaml values onboarding applies on approve. Equals the gate's recommended options. */
export const OnboardingProposalSchema = z.strictObject({
  baseBranch: z.string().trim().min(1),
  /** null removes the setup key. */
  setup: z.string().trim().min(1).nullable(),
  /** '' means no check; WorkflowSchema applies the vars.check rules when the applier validates factory.yaml. */
  check: z.string().trim(),
  deploy: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('command'), run: z.string().trim().min(1) }),
    /** Removes the deploy stage; vars.deploy is left as is. */
    z.strictObject({ kind: z.literal('remove-stage') }),
  ]),
  designStage: z.enum(['keep', 'remove']),
});
export type OnboardingProposal = z.infer<typeof OnboardingProposalSchema>;
