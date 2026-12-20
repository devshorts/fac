import { z } from 'zod';

import { CHECK_VAR, checkCommandOf, parseCheckCommand } from './stages/check-command.js';
import { unknownGateNotePlaceholders } from './stages/gate-note.js';
import { type PathRules, PathRulesSchema } from './stages/path-rules.js';

const NAME = /^[a-z][a-z0-9-]*$/;

/** ollama: the claude CLI against the workflow's ollamaUrl (see runners/ollama-runner.ts). */
export const RunnerKindSchema = z.enum(['claude', 'agy', 'ollama']);
export type RunnerKind = z.infer<typeof RunnerKindSchema>;

/**
 * none: no tools at all; the agent sees only its prompt. claude and ollama only.
 * task-files: may read the repo and write only inside the task folder. Shell is limited to read-only git
 * and, under claude, the workflow's vars.check command (see runners/claude-protocol.ts checkCommandRules).
 * full: may edit the worktree and run commands.
 */
export const PermissionLevelSchema = z.enum(['none', 'task-files', 'full']);
export type PermissionLevel = z.infer<typeof PermissionLevelSchema>;

/** What a run that fixes a send-back uses instead of the persona's model. */
export const LowEffortSchema = z
  .strictObject({
    /** Absent: the persona's model. */
    model: z.string().min(1).optional(),
    /** Passed to the runner as is, e.g. claude --effort <level>; a runner without an effort flag ignores it. */
    effort: z.string().min(1).optional(),
  })
  .refine(value => value.model !== undefined || value.effort !== undefined, 'set model, effort or both');

/** One rung of a persona's escalation: what its runs use once the stage's work has failed `after` times. */
export const EscalationStepSchema = z
  .strictObject({
    after: z.number().int().positive(),
    /** Absent: the persona's runner. */
    runner: RunnerKindSchema.optional(),
    /** Absent: the persona's model, or the default of `runner` when the step sets one. */
    model: z.string().min(1).optional(),
    /** Passed to the runner as is, e.g. claude --effort <level>. */
    effort: z.string().min(1).optional(),
  })
  .refine(
    ({ runner, model, effort }) => runner !== undefined || model !== undefined || effort !== undefined,
    'set runner, model or effort'
  );
export type EscalationStep = z.infer<typeof EscalationStepSchema>;

export const EscalationSchema = z
  .array(EscalationStepSchema)
  .min(1)
  .refine(
    steps => steps.every(({ after }, index) => after > (steps[index - 1]?.after ?? 0)),
    'each step must have a higher `after` than the one before it'
  );

const PersonaFieldsSchema = z.strictObject({
  name: z.string().regex(NAME),
  description: z.string().min(1),
  runner: RunnerKindSchema.default('claude'),
  model: z.string().optional(),
  /** Used by the fix runs the stage's fixWith selects; absent: they run like any other. */
  lowEffort: LowEffortSchema.optional(),
  permissions: PermissionLevelSchema.default('task-files'),
  /** Extra claude tool rules auto-approved on top of the permission level, e.g. "Bash(pnpm test:*)". */
  allowedTools: z.array(z.string()).default([]),
  /** Task-folder file names given to the persona as inputs. Missing files are listed as not yet written. */
  reads: z.array(z.string()).default([]),
  /**
   * Task-folder file names the persona must write during the run; a rewrite with the same content counts. A file left
   * as an earlier run wrote it counts only when the run repeats that one, e.g. after a pause, with nothing new to act on.
   */
  writes: z.array(z.string()).default([]),
  /** When set, the driver writes the persona's final turn text into this task-folder file. */
  captureTo: z.string().optional(),
  /** When true the persona must end with `VERDICT: PASS` or `VERDICT: FAIL`; a missing verdict counts as FAIL. */
  verdict: z.boolean().default(false),
  /** When false fac passes no vars.check to the persona's session, so the session gets no allow rule for it. */
  runsCheck: z.boolean().default(true),
  prompt: z.string().min(1),
});

/** The rule a runner ollama persona or escalation step breaks when it names no model. */
export const OLLAMA_MODEL_RULE = 'runner ollama needs a model: any tag from "ollama list", such as qwen3-coder:30b';

/** The rule an agy run without tools breaks; agy has no switch that turns its tools off. */
export const NO_TOOLS_RUNNER_RULE = 'permissions: none needs runner claude or ollama';

export const PersonaSchema = PersonaFieldsSchema.refine(
  ({ runner, model }) => runner !== 'ollama' || model !== undefined,
  { path: ['model'], error: OLLAMA_MODEL_RULE }
)
  .refine(({ permissions, runner }) => permissions !== 'none' || runner !== 'agy', {
    path: ['runner'],
    error: NO_TOOLS_RUNNER_RULE,
  })
  .refine(
    ({ permissions, writes, allowedTools }) =>
      permissions !== 'none' || (writes.length === 0 && allowedTools.length === 0),
    { path: ['permissions'], error: 'permissions: none allows no writes or allowedTools' }
  );
export type Persona = z.infer<typeof PersonaSchema>;

/** Every task file a run of the persona produces: writes, then captureTo, deduped. */
export function personaOutputs(persona: Pick<Persona, 'captureTo' | 'writes'>): string[] {
  const captured = persona.captureTo === undefined ? [] : [persona.captureTo];

  return [...new Set([...persona.writes, ...captured])];
}

/**
 * Gates apply AFTER a stage passes.
 * auto: continue. human: wait for approve/reply. if-needed: wait only when the persona says `NEEDS_HUMAN: YES`
 * (a missing signal counts as YES).
 */
export const GateSchema = z.enum(['auto', 'human', 'if-needed']);
export type Gate = z.infer<typeof GateSchema>;

export const TaskSizeSchema = z.enum(['small', 'medium', 'large']);
export type TaskSize = z.infer<typeof TaskSizeSchema>;

export const RiskTierSchema = z.enum(['low', 'medium', 'high']);
export type RiskTier = z.infer<typeof RiskTierSchema>;

/** The gate a gateByRisk stage applies for a tier. */
export const RiskGateSchema = z.enum(['auto', 'human']);
export type RiskGate = z.infer<typeof RiskGateSchema>;

/** Which tasks pass a gateByRisk stage without waiting, by the RISK signal of the task. */
export const RiskPolicySchema = z.strictObject({
  low: RiskGateSchema.default('auto'),
  medium: RiskGateSchema.default('human'),
  high: RiskGateSchema.default('human'),
  /** A task without a RISK signal. */
  unscored: RiskGateSchema.default('human'),
  /** Every task, scored or not, passes a gateByRisk gate; path rules still hold. */
  everyTaskAuto: z.boolean().default(false),
});
export type RiskPolicy = z.infer<typeof RiskPolicySchema>;

/** The sizes a stage, or a persona of a stage, runs for; every size when it lists none. */
export function sizesOf(runs: { sizes?: readonly TaskSize[] }): readonly TaskSize[] {
  return runs.sizes ?? TaskSizeSchema.options;
}

/** Upper snake case; matched case-insensitively in persona output as `<NAME>: YES|NO`. */
export const SignalNameSchema = z.string().regex(/^[A-Z][A-Z0-9_]*$/, 'must be upper snake case, e.g. FINDINGS');

export const SkipUnlessSchema = z.strictObject({
  /** An earlier stage that runs one or more personas. */
  stage: z.string(),
  signal: SignalNameSchema,
});
export type SkipUnless = z.infer<typeof SkipUnlessSchema>;

/** sizeSet: the task's size was fixed when it was created (`fac new --size`), not by a SIZE signal. */
export const SkipWhenSchema = z.enum(['sizeSet']);
export type SkipWhen = z.infer<typeof SkipWhenSchema>;

const stageCommon = {
  name: z.string().regex(NAME),
  description: z.string().min(1),
  gate: GateSchema.default('auto'),
  /** gate must be human; the workflow's riskPolicy may open it for the task's risk tier. */
  gateByRisk: z.boolean().default(false),
  /** Only a persona of a stage with this set can give the task its `RISK:` tier; set it on intake. */
  scoresRisk: z.boolean().default(false),
  /** Sizes this stage runs for; absent = every size. A task without a size runs every stage. */
  sizes: z.array(TaskSizeSchema).min(1).optional(),
  /**
   * Run unless every persona in the latest round of `stage` reported `<signal>: NO`; skip when that stage never ran or
   * was skipped.
   */
  skipUnless: SkipUnlessSchema.optional(),
  /** Skip when this holds for the task; absent = never. */
  skipWhen: SkipWhenSchema.optional(),
  /**
   * Run this persona stage again after a rebase conflict fix. Absent, a conflict fix skips every persona stage without
   * a human gate on its way back to the stage that conflicted, because only the fix is new.
   */
  runsAfterConflict: z.boolean().optional(),
  /** Task note while the task waits at this stage's gate. ${FAC_*} placeholders; see config/stages/gate-note.ts. */
  gateNote: z
    .string()
    .trim()
    .min(1)
    .regex(/^[^\r\n]+$/, 'gateNote must be a single line')
    .optional(),
};

const loopFields = {
  /** Stage to jump back to when this stage fails. Must be an earlier stage. */
  onFail: z.string().optional(),
  /** How many times this stage may fail back to onFail before the task is blocked. */
  maxLoops: z.number().int().positive().default(2),
  /** How many times a rebase conflict may send this stage back to onFail per stage visit. Separate from maxLoops. */
  conflictLoops: z.number().int().positive().default(2),
};

export const FixModelSchema = z.enum(['low-effort', 'default']);
export type FixModel = z.infer<typeof FixModelSchema>;

/** One model for every cause, or one per cause; a cause left out is low-effort. */
export const FixWithSchema = z.union([
  FixModelSchema,
  z.strictObject({ conflict: FixModelSchema.optional(), failure: FixModelSchema.optional() }),
]);

/** Why a task was sent back: a rebase conflict, or any other failure of a stage with onFail. */
export type FixCause = 'conflict' | 'failure';

/** true waits up to DEFAULT_CONFLICT_WAIT_MINUTES; maxMinutes sets another limit. */
export const ConflictWaitSchema = z.union([z.boolean(), z.strictObject({ maxMinutes: z.number().int().positive() })]);

const waitFields = {
  /** The task waits before this stage until every task it depends on is done; absent = false. */
  waitForDependencies: z.boolean().optional(),
  /**
   * One task at a time enters this stage, and none while another task has an open conflict fix; absent = false. See
   * queue/stage-holds.ts.
   */
  waitForConflicts: ConflictWaitSchema.optional(),
  /**
   * Before this stage runs, a person must approve every changed file that the base branch's pathRules name; absent =
   * false. Set it on the stage that merges. See engine/driver/checks/path-rule-check.ts.
   */
  enforcesPathRules: z.boolean().optional(),
};

const fixFields = {
  /** Whether a send-back to this stage runs its personas on their lowEffort settings; absent = low-effort. */
  fixWith: FixWithSchema.optional(),
};

/** Over a cap without a proposed split, or without a readable size, the task waits at the stage's gate. */
export const SizeCapSchema = z
  .strictObject({
    /** Task-folder file that states the planned size; a persona of the stage must write it. */
    file: z.string().min(1),
    /** Most production files a change may touch; absent = not checked. */
    maxFiles: z.number().int().positive().optional(),
    /** Most production lines a change may add; absent = not checked. */
    maxLines: z.number().int().positive().optional(),
    /** Task-folder files; content in any of them counts as a proposed split. Absent = no split lifts the cap. */
    splitFiles: z.array(z.string().min(1)).min(1).optional(),
  })
  .refine(cap => cap.maxFiles !== undefined || cap.maxLines !== undefined, 'set maxFiles, maxLines or both')
  .refine(cap => !(cap.splitFiles ?? []).includes(cap.file), 'splitFiles must not list file');
export type SizeCap = z.infer<typeof SizeCapSchema>;

const sizeCapFields = {
  /** Checked after the stage passes; see engine/driver/checks/size-cap.ts. Absent = no check. */
  sizeCap: SizeCapSchema.optional(),
};

/** A command that runs once the stage has passed and its task is about to wait; its failure only adds to the gate note. */
export const BeforeGateSchema = z.strictObject({
  /** Shell command, run in the worktree with the FAC_* environment. */
  run: z.string().trim().min(1),
  /** Minutes before fac stops it. */
  maxMinutes: z.number().positive().default(10),
});
export type BeforeGate = z.infer<typeof BeforeGateSchema>;

const beforeGateFields = {
  /** Absent = the task waits at once. */
  beforeGate: BeforeGateSchema.optional(),
};

/** Limits on one agent run. Reaching one blocks the task for a person; see engine/driver/limits/run-limits.ts. */
export const RunLimitsSchema = z.strictObject({
  /** US dollars; absent = no cost limit. Works only with a runner that reports a cost. */
  maxCostUsd: z.number().positive().optional(),
  /** Minutes the agent runs; absent = no time limit. */
  maxMinutes: z.number().positive().optional(),
});
export type RunLimits = z.infer<typeof RunLimitsSchema>;

export const WorkflowLimitsSchema = z.strictObject({
  /** Each agent run of a stage without limits of its own, and each brief update. */
  run: RunLimitsSchema.optional(),
  /** All runs of a task together. maxCostUsd: US dollars; a resume after the task reached it allows as much again. */
  task: z.strictObject({ maxCostUsd: z.number().positive().optional() }).optional(),
});

const limitFields = {
  /** Replaces the workflow's limits.run as a whole for the runs of this stage. */
  limits: RunLimitsSchema.optional(),
};

const brainstormFields = {
  /**
   * A task created in brainstorm mode holds after this stage; absent on every stage = the first stage that runs
   * personas. One stage at most.
   */
  brainstormStop: z.boolean().optional(),
};

/** Which persona runs, and its overrides for this stage. */
const personaFields = {
  persona: z.string(),
  /** Replaces persona.reads for this stage; see config/personas/stage-persona.ts. */
  reads: z.array(z.string()).optional(),
  /** Replaces persona.writes for this stage; see config/personas/stage-persona.ts. */
  writes: z.array(z.string()).optional(),
  /**
   * The runner and model to move to as the stage's work fails. A failure of a later stage whose onFail names this stage
   * counts, and so does this stage's own failure when it has no onFail. A run error of this stage always counts.
   * Rebase conflicts do not.
   */
  escalate: EscalationSchema.optional(),
};

export const PersonaStageSchema = z.strictObject({
  ...stageCommon,
  ...loopFields,
  ...waitFields,
  ...fixFields,
  ...sizeCapFields,
  ...beforeGateFields,
  ...limitFields,
  ...brainstormFields,
  ...personaFields,
  /** The persona may write split.json, which proposes separate tasks; the task then waits at the gate. Absent = false. */
  proposesSplit: z.boolean().optional(),
});
export type PersonaStage = z.infer<typeof PersonaStageSchema>;

/** One persona of a stage that runs several. */
export const PersonaEntrySchema = z.strictObject({
  ...personaFields,
  /** Task sizes this persona runs for; absent = every size the stage runs for. A task without a size runs every entry. */
  sizes: z.array(TaskSizeSchema).min(1).optional(),
  /** Runs this persona once more for each touched scope with review notes. Needs gate: auto. Absent = no scope runs. */
  perScope: z
    .strictObject({
      /** The persona's writes that each scope run writes too, under scopedFileName; it leaves the others to the root run. */
      writes: z.array(z.string()).min(1),
    })
    .optional(),
});
export type PersonaEntry = z.infer<typeof PersonaEntrySchema>;

/**
 * Runs and sessions are told apart by persona name and scope; a scope run is not a second entry, so a stage may list
 * each name once.
 */
function checkListedOnce(stage: { personas: readonly PersonaEntry[] }, ctx: z.RefinementCtx): void {
  const listed = new Set<string>();

  stage.personas.forEach(({ persona }, index) => {
    if (listed.has(persona)) {
      const message = `persona "${persona}" is listed twice`;
      ctx.addIssue({ code: 'custom', path: ['personas', index, 'persona'], message });
    }
    listed.add(persona);
  });
}

/** An empty list is left to the schema's own minimum, so it is not reported once more per size. */
function checkSizesCovered(
  stage: { personas: readonly PersonaEntry[]; sizes?: readonly TaskSize[] },
  ctx: z.RefinementCtx
): void {
  if (stage.personas.length === 0) {
    return;
  }
  const covered = new Set(stage.personas.flatMap(sizesOf));

  for (const size of sizesOf(stage).filter(size => !covered.has(size))) {
    ctx.addIssue({ code: 'custom', path: ['personas'], message: `no persona runs for size ${size}` });
  }
}

/**
 * Runs every entry that fits the task's size at the same time and combines their results, in list order, into one: the
 * stage passes only when every persona passes, and loops back at most once per round (see engine/driver/personas/persona-results.ts).
 */
export const PersonaGroupStageSchema = z
  .strictObject({
    ...stageCommon,
    ...loopFields,
    ...waitFields,
    ...fixFields,
    ...sizeCapFields,
    ...beforeGateFields,
    ...limitFields,
    ...brainstormFields,
    personas: z.array(PersonaEntrySchema).min(1),
  })
  .superRefine(checkListedOnce)
  .superRefine(checkSizesCovered);
export type PersonaGroupStage = z.infer<typeof PersonaGroupStageSchema>;

/** Runs `sh -c <run>` in the task worktree with the FAC_* environment (see engine/driver/stage/command-env.ts). */
export const CommandStageSchema = z.strictObject({
  ...stageCommon,
  ...loopFields,
  ...waitFields,
  run: z.string().min(1),
  /**
   * Passing means the branch is on the remote with its pull request open, so a sibling that waits for the task may
   * start on top of the branch; absent = false.
   */
  publishesBranch: z.boolean().optional(),
  /** Only one task in the repo runs this stage at a time; the others wait for their turn and keep their maxParallel slot. */
  exclusive: z.boolean().default(false),
});
export type CommandStage = z.infer<typeof CommandStageSchema>;

/** Removes the task worktree, and the branch too when the task needed no change. Blocks if the worktree is dirty. */
export const CleanupStageSchema = z.strictObject({ ...stageCommon, action: z.literal('cleanup') });
export type CleanupStage = z.infer<typeof CleanupStageSchema>;

/** Copies the approved onboarding drafts into .factory/ (onboard/onboarding-applier.ts). Only in the onboarding workflow. */
export const ApplyOnboardingStageSchema = z.strictObject({ ...stageCommon, action: z.literal('apply-onboarding') });
export type ApplyOnboardingStage = z.infer<typeof ApplyOnboardingStageSchema>;

/** Runs the scan's candidate setup and checks in the worktree (onboard/check-trials.ts). Only in the onboarding workflow. */
export const TrialChecksStageSchema = z.strictObject({ ...stageCommon, action: z.literal('trial-checks') });
export type TrialChecksStage = z.infer<typeof TrialChecksStageSchema>;

/**
 * A hook point named for the stage: runs the steps that the touched scopes attach to it, all at once, and passes when
 * every step passes. Skipped when no touched scope has a step here. See engine/driver/stage/driver-hook-steps.ts.
 */
export const HookStageSchema = z.strictObject({ ...stageCommon, ...loopFields, hook: z.literal(true) });
export type HookStage = z.infer<typeof HookStageSchema>;

export const StageSchema = z.union([
  PersonaStageSchema,
  PersonaGroupStageSchema,
  CommandStageSchema,
  CleanupStageSchema,
  ApplyOnboardingStageSchema,
  TrialChecksStageSchema,
  HookStageSchema,
]);
export type Stage = z.infer<typeof StageSchema>;

export function isPersonaStage(stage: Stage): stage is PersonaStage {
  return 'persona' in stage;
}

/** Whether the stage may propose to split its task. */
export function canProposeSplit(stage: Stage | undefined): boolean {
  return stage !== undefined && isPersonaStage(stage) && stage.proposesSplit === true;
}

export function isPersonaGroupStage(stage: Stage): stage is PersonaGroupStage {
  return 'personas' in stage;
}

/** The personas a stage runs, in order: [stage] for a persona stage, a group's entries, [] otherwise. */
export function personaEntries(stage: Stage): readonly PersonaEntry[] {
  if (isPersonaGroupStage(stage)) {
    return stage.personas;
  }

  return isPersonaStage(stage) ? [stage] : [];
}

/** A stage that runs no personas: a command, hook or action stage. */
export function runsNoPersonas(stage: Stage): stage is Exclude<Stage, PersonaStage | PersonaGroupStage> {
  return !isPersonaStage(stage) && !isPersonaGroupStage(stage);
}

/** The model a send-back to the stage runs on; 'default' for a stage that runs no persona. */
export function fixModelOf(stage: Stage, cause: FixCause): FixModel {
  if (runsNoPersonas(stage)) {
    return 'default';
  }
  const { fixWith } = stage;
  const model = typeof fixWith === 'object' ? fixWith[cause] : fixWith;

  return model ?? 'low-effort';
}

/** undefined for a stage without the key and for stages that run no persona. */
export function sizeCapOf(stage: Stage): SizeCap | undefined {
  return 'sizeCap' in stage ? stage.sizeCap : undefined;
}

/** undefined for a stage without the key and for stages that run no persona. */
export function beforeGateOf(stage: Stage): BeforeGate | undefined {
  return 'beforeGate' in stage ? stage.beforeGate : undefined;
}

/** Scope runs never wait at a gate: a reply resumes the stage's root sessions only. */
function checkNoPerScope(stage: Stage, index: number, ctx: z.RefinementCtx): void {
  personaEntries(stage).forEach((entry, entryIndex) => {
    if (entry.perScope !== undefined) {
      const path = ['stages', index, 'personas', entryIndex, 'perScope'];
      ctx.addIssue({ code: 'custom', path, message: 'perScope needs gate: auto' });
    }
  });
}

/** gateByRisk may open a gate, so the stage needs gate: human and no option that relies on a gate that always waits. */
function checkGateByRisk(stage: Stage, index: number, ctx: z.RefinementCtx): void {
  if (stage.gate !== 'human') {
    ctx.addIssue({ code: 'custom', path: ['stages', index, 'gateByRisk'], message: 'gateByRisk needs gate: human' });
  }

  const waiting = [
    canProposeSplit(stage) ? 'proposesSplit' : undefined,
    sizeCapOf(stage) === undefined ? undefined : 'sizeCap',
    beforeGateOf(stage) === undefined ? undefined : 'beforeGate',
  ];

  for (const key of waiting.filter(name => name !== undefined)) {
    ctx.addIssue({
      code: 'custom',
      path: ['stages', index, key],
      message: `${key} needs a gate that always waits, so not with gateByRisk`,
    });
  }
}

export function isCommandStage(stage: Stage): stage is CommandStage {
  return 'run' in stage;
}

export function isHookStage(stage: Stage): stage is HookStage {
  return 'hook' in stage;
}

export function isCleanupStage(stage: Stage): stage is CleanupStage {
  return 'action' in stage && stage.action === 'cleanup';
}

export function isApplyOnboardingStage(stage: Stage): stage is ApplyOnboardingStage {
  return 'action' in stage && stage.action === 'apply-onboarding';
}

export function isTrialChecksStage(stage: Stage): stage is TrialChecksStage {
  return 'action' in stage && stage.action === 'trial-checks';
}

/** Where a failing stage loops back to and how often; undefined when it has no onFail (or is a cleanup stage). */
export function loopTarget(stage: Stage): { onFail: string; maxLoops: number; conflictLoops: number } | undefined {
  if (!('onFail' in stage) || stage.onFail === undefined) {
    return undefined;
  }

  return { onFail: stage.onFail, maxLoops: stage.maxLoops, conflictLoops: stage.conflictLoops };
}

/** Whether a task waits before the stage until every task it depends on is done. */
export function waitsForDependencies(stage: Stage): boolean {
  return 'waitForDependencies' in stage && stage.waitForDependencies === true;
}

export const DEFAULT_CONFLICT_WAIT_MINUTES = 60;

/** Undefined when the stage does not wait for conflicts. */
export function conflictWaitOf(stage: Stage): { maxMinutes: number } | undefined {
  const wait = 'waitForConflicts' in stage ? stage.waitForConflicts : undefined;
  if (wait === undefined || wait === false) {
    return undefined;
  }

  return wait === true ? { maxMinutes: DEFAULT_CONFLICT_WAIT_MINUTES } : wait;
}

/** Whether a task waits before this stage, for its dependencies or for conflicts. */
export function waitsAtStage(stage: Stage): boolean {
  return waitsForDependencies(stage) || conflictWaitOf(stage) !== undefined;
}

/** The conflict wait of the stage named `name`; undefined when it has none or the workflow no longer has the stage. */
export function conflictWaitAt(workflow: Workflow, name: string): { maxMinutes: number } | undefined {
  const stage = workflow.stages.find(candidate => candidate.name === name);

  return stage === undefined ? undefined : conflictWaitOf(stage);
}

/** Whether a person must approve changes to files that pathRules name before the stage runs. */
export function enforcesPathRules(stage: Stage): boolean {
  return 'enforcesPathRules' in stage && stage.enforcesPathRules === true;
}

/** Whether a task's branch is published once the stage has passed. */
export function publishesBranch(stage: Stage): boolean {
  return isCommandStage(stage) && stage.publishesBranch === true;
}

function isBrainstormStop(stage: Stage): boolean {
  return 'brainstormStop' in stage && stage.brainstormStop === true;
}

/** Index of the stage with brainstormStop: true; else of the first persona or persona-group stage; else 0. */
export function brainstormStopIndex({ stages }: { stages: readonly Stage[] }): number {
  const declared = stages.findIndex(isBrainstormStop);
  const stop = declared < 0 ? stages.findIndex(stage => !runsNoPersonas(stage)) : declared;

  return Math.max(stop, 0);
}

/** A second stop would never hold a task, so it is a mistake. */
function checkOneBrainstormStop({ stages }: { stages: readonly Stage[] }, ctx: z.RefinementCtx): void {
  const first = stages.find(isBrainstormStop);

  stages.forEach((stage, index) => {
    if (first !== undefined && stage !== first && isBrainstormStop(stage)) {
      ctx.addIssue({
        code: 'custom',
        path: ['stages', index, 'brainstormStop'],
        message: `brainstormStop is already set on stage "${first.name}"`,
      });
    }
  });
}

/** Rules that no stage enforces would protect nothing. */
function checkPathRulesEnforced(
  { pathRules, stages }: { pathRules?: PathRules; stages: readonly Stage[] },
  ctx: z.RefinementCtx
): void {
  if (pathRules === undefined || pathRules['needs-human'].length === 0 || stages.some(enforcesPathRules)) {
    return;
  }

  ctx.addIssue({
    code: 'custom',
    path: ['pathRules'],
    message: 'no stage enforces these rules; set enforcesPathRules: true on the stage that merges',
  });
}

/** claude --permission-mode used for personas with permissions: full. */
export const ClaudeFullModeSchema = z.enum(['auto', 'bypassPermissions']);
export type ClaudeFullMode = z.infer<typeof ClaudeFullModeSchema>;

export const TuiPaletteSchema = z.enum(['truecolor', 'terminal']);
export type TuiPalette = z.infer<typeof TuiPaletteSchema>;

export const ControlSessionSettingsSchema = z.strictObject({
  /** Program run in the TUI's control tab, in the repo root; looked up on PATH. */
  command: z.string().min(1).default('claude'),
  /** Its arguments; the default opens the /factory skill as the first prompt. */
  args: z.array(z.string()).default(['/factory']),
});

export const TuiSettingsSchema = z.strictObject({
  /** SGR mouse reporting in the TUI; M toggles it for the session. */
  mouse: z.boolean().default(true),
  /** Joins the stage row with U+E0B0 and U+E0B1, which only powerline and Nerd Fonts have. */
  powerline: z.boolean().default(false),
  /** truecolor: fac's own colors. terminal: the terminal's ANSI colors and default foreground. */
  palette: TuiPaletteSchema.default('truecolor'),
  /** Starts the web dashboard inside the TUI unless a live one is recorded in .factory/web.json; stops it on exit. */
  web: z.boolean().default(true),
  control: ControlSessionSettingsSchema.prefault({}),
});

export const WorkflowSchema = z
  .strictObject({
    baseBranch: z.string().default('main'),
    branchPrefix: z.string().default('factory/'),
    /** How many tasks may have an agent at work at once; the queue starts tasks up to this cap. */
    maxParallel: z.number().int().positive().default(3),
    /** Days a done task is kept after its last change; absent = forever. */
    pruneAfterDays: z.number().int().positive().optional(),
    /**
     * Shell command run in each new worktree before the first stage, and again when the task moves to a newer base,
     * e.g. "pnpm install". Must be safe to repeat.
     */
    setup: z.string().optional(),
    /** Task file whose paths pick a task's scopes until its branch has changes; absent = only the diff picks them. */
    plannedFilesIn: z.string().min(1).optional(),
    /** Exported to commands and personas as FAC_VAR_<NAME_UPPER_SNAKE>. */
    vars: z.record(z.string(), z.string()).default({}),
    /**
     * How many times a task may go back to an earlier stage, over all its stages, failures and rebase conflicts
     * together, before it is blocked for a person. Resuming the blocked task allows as many again.
     */
    maxCycles: z.number().int().positive().default(2),
    /** Cost and time at which fac stops a run or a task for a person; absent = no limits. */
    limits: WorkflowLimitsSchema.optional(),
    claudeFullMode: ClaudeFullModeSchema.default('auto'),
    /** Whether claude agents load skills, MCP servers and subagents; each adds to the tokens every run starts with. */
    claudeExtensions: z.boolean().default(false),
    /** The Ollama server that personas with runner ollama use. */
    ollamaUrl: z.url({ protocol: /^https?$/ }).default('http://localhost:11434'),
    /** Persona that updates the brief of a task that has not started; absent means brief-editor. */
    briefPersona: z.string().optional(),
    /** Persona that changes the TUI's layout for `fac layout ask`; absent means layout-editor. */
    layoutPersona: z.string().optional(),
    /** Files that need a person's approval; absent = none. A task is held to the copy on the base branch. */
    pathRules: PathRulesSchema.optional(),
    /** Which tasks pass a gateByRisk stage without waiting; absent = RiskPolicySchema defaults. */
    riskPolicy: RiskPolicySchema.optional(),
    stages: z.array(StageSchema).min(1),
    tui: TuiSettingsSchema.prefault({}),
  })
  .superRefine((workflow, ctx) => {
    const seen = new Map<string, Stage>();

    workflow.stages.forEach((stage, index) => {
      if (seen.has(stage.name)) {
        ctx.addIssue({ code: 'custom', path: ['stages', index, 'name'], message: `duplicate stage "${stage.name}"` });
      }
      const onFail = loopTarget(stage)?.onFail;
      if (onFail !== undefined && !seen.has(onFail)) {
        ctx.addIssue({
          code: 'custom',
          path: ['stages', index, 'onFail'],
          message: `onFail "${onFail}" must name an earlier stage`,
        });
      }
      const ref = stage.skipUnless?.stage;
      const referenced = ref === undefined ? undefined : seen.get(ref);
      if (ref !== undefined && (referenced === undefined || runsNoPersonas(referenced))) {
        ctx.addIssue({
          code: 'custom',
          path: ['stages', index, 'skipUnless', 'stage'],
          message: `skipUnless.stage "${ref}" must name an earlier persona stage`,
        });
      }
      if (canProposeSplit(stage) && stage.gate === 'auto') {
        ctx.addIssue({
          code: 'custom',
          path: ['stages', index, 'proposesSplit'],
          message: 'proposesSplit needs gate: human or if-needed',
        });
      }
      seen.set(stage.name, stage);

      if (sizeCapOf(stage) !== undefined && stage.gate === 'auto') {
        ctx.addIssue({
          code: 'custom',
          path: ['stages', index, 'sizeCap'],
          message: 'sizeCap needs gate: human or if-needed',
        });
      }

      if (beforeGateOf(stage) !== undefined && stage.gate === 'auto') {
        ctx.addIssue({
          code: 'custom',
          path: ['stages', index, 'beforeGate'],
          message: 'beforeGate needs gate: human or if-needed',
        });
      }

      if (stage.gateByRisk) {
        checkGateByRisk(stage, index, ctx);
      }

      if (stage.gate !== 'auto') {
        checkNoPerScope(stage, index, ctx);
      }

      for (const name of unknownGateNotePlaceholders(stage.gateNote ?? '', workflow.vars)) {
        ctx.addIssue({
          code: 'custom',
          path: ['stages', index, 'gateNote'],
          message: `gateNote names unknown placeholder \${${name}}`,
        });
      }
    });

    const check = checkCommandOf(workflow.vars);
    if (check !== undefined) {
      const parsed = parseCheckCommand(check);
      if (!parsed.ok) {
        ctx.addIssue({ code: 'custom', path: ['vars', CHECK_VAR], message: parsed.reason });
      }
    }
  })
  .superRefine(checkOneBrainstormStop)
  .superRefine(checkPathRulesEnforced);
export type Workflow = z.infer<typeof WorkflowSchema>;

/** The stage's own limits, else limits.run, which also covers runs outside the workflow's stages; {} without either. */
export function runLimitsOf(workflow: Workflow, stageName: string): RunLimits {
  const stage = workflow.stages.find(candidate => candidate.name === stageName);
  const own = stage !== undefined && 'limits' in stage ? stage.limits : undefined;

  return own ?? workflow.limits?.run ?? {};
}

/** Everything loaded from a repo's .factory folder. Produced by config/loader.ts. */
export interface FactoryConfig {
  workflow: Workflow;
  personas: ReadonlyMap<string, Persona>;
  /** context/*.md, file name -> content, sorted by name. */
  contextDocs: ReadonlyArray<{ name: string; content: string }>;
  /** personas/<name>.local.md, persona name -> content. */
  localNotes: ReadonlyMap<string, string>;
}

/** The stages of a workflow with the personas they name. */
export type ConfiguredWorkflow = Pick<FactoryConfig, 'personas' | 'workflow'>;
