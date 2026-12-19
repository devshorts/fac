import { z } from 'zod';

import { type Checked, parseJson } from '../config/parsing/zod-issues.js';
import { parseCheckCommand } from '../config/stages/check-command.js';

export const ONBOARDER_PERSONA = 'onboarder';

/** Task-folder names the onboarding stages write and read. current/ is the .factory/ snapshot taken at start. */
export const ONBOARDING_FILES = {
  summary: 'onboarding.md',
  proposal: 'proposal.json',
  drafts: 'drafts',
  scanNotes: 'scan.md',
  candidates: 'candidates.json',
  trials: 'check-trials.json',
  current: 'current',
} as const;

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

/** candidates.json: what the scan stage found for the trial-checks stage to run. */
export const CandidatesSchema = z.strictObject({
  /** null: no install step. */
  setup: z.string().trim().min(1).nullable(),
  checks: z.array(z.strictObject({ name: z.string().trim().min(1), command: z.string().trim().min(1) })),
});
export type Candidates = z.infer<typeof CandidatesSchema>;

const TrialSchema = z.strictObject({
  name: z.string(),
  command: z.string(),
  passed: z.boolean(),
  /** 0 when not run (the command failed to parse, or setup failed). */
  durationMs: z.number().int().nonnegative(),
  /** 'exit code 0' | 'exit code N: <last output line>' | 'not run: <parse reason>' | 'not run: setup failed' */
  reason: z.string().min(1),
});

/** check-trials.json: the trial-checks stage's result. */
export const CheckTrialsSchema = z.strictObject({
  /** null when candidates.setup is null. */
  setup: TrialSchema.omit({ name: true }).nullable(),
  /** Same order and length as candidates.checks. */
  checks: z.array(TrialSchema),
});
export type CheckTrials = z.infer<typeof CheckTrialsSchema>;
export type CheckTrial = CheckTrials['checks'][number];

/** Failed trials whose every && segment is a segment of check; an unparseable command counts as one trimmed segment. */
export function failedTrialsIn(check: string, trials: CheckTrials): CheckTrial[] {
  if (check.trim() === '') {
    return [];
  }
  const proposed = new Set(segmentsOf(check));

  return trials.checks.filter(
    trial => !trial.passed && segmentsOf(trial.command).every(segment => proposed.has(segment))
  );
}

function segmentsOf(command: string): readonly string[] {
  const parsed = parseCheckCommand(command);

  return parsed.ok ? parsed.segments : [command.trim()];
}

/** A task-folder JSON file's content checked against schema; reasons are "<name> is missing from the task folder" or "<name> is invalid: ...". */
export function parseOnboardingFile<T>(input: {
  name: string;
  raw: string | undefined;
  schema: z.ZodType<T>;
}): Checked<T> {
  if (input.raw === undefined) {
    return { ok: false, reason: `${input.name} is missing from the task folder` };
  }
  const parsed = parseJson(input.schema, input.raw);

  return parsed.ok ? parsed : { ok: false, reason: `${input.name} is invalid: ${parsed.reason}` };
}
