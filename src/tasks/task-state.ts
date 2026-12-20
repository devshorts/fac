import { z } from 'zod';

import { RiskTierSchema, RunnerKindSchema, TaskSizeSchema } from '../config/schema.js';

export const TaskStatusSchema = z.enum([
  'ready',
  'running',
  'awaiting_gate',
  /**
   * Before a stage with waitForDependencies while a task it depends on is not done, or before one with waitForConflicts
   * while a StageHold (queue/stage-holds.ts) keeps it out; continues by itself.
   */
  'awaiting_tasks',
  /** Held at its stage while a person talks with its agent; goes on once they end the brainstorm. */
  'brainstorming',
  'paused',
  'blocked',
  'failed',
  'done',
  'cancelled',
  /** Its work goes on in the tasks made from its proposed split; those name it as their parent. */
  'split',
]);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

/** change: a normal task through the repo's workflow. onboard: fac's built-in onboarding workflow (engine/workflow/task-workflow.ts). */
export const TaskKindSchema = z.enum(['change', 'onboard']);
export type TaskKind = z.infer<typeof TaskKindSchema>;

/**
 * skipped: the stage did not run (the task needs no change, its sizes exclude the task's size, or a conflict fix, its
 * skipWhen or its skipUnless skips it). before-gate: the stage's beforeGate command, after its personas passed.
 */
export const RunKindSchema = z.enum([
  'setup',
  'persona',
  'command',
  'cleanup',
  'apply-onboarding',
  'trial-checks',
  'before-gate',
  'skipped',
]);
export type RunKind = z.infer<typeof RunKindSchema>;

/** Token counts a runner CLI reported. Absent fields were not reported. */
export const RunTokensSchema = z.strictObject({
  inputTokens: z.number().int().nonnegative().optional(),
  outputTokens: z.number().int().nonnegative().optional(),
  cacheReadTokens: z.number().int().nonnegative().optional(),
  cacheCreationTokens: z.number().int().nonnegative().optional(),
});
export type RunTokens = z.infer<typeof RunTokensSchema>;

/** Tokens plus the cost of one run (or a sum of runs). Absent fields were not reported. */
export const RunUsageSchema = RunTokensSchema.extend({
  /** US dollars attributable to this run, derived from what the CLI reported; fac never estimates cost. */
  costUsd: z.number().nonnegative().optional(),
});
export type RunUsage = z.infer<typeof RunUsageSchema>;

/** What a persona run that passed left behind, so that a repeat of it need not write the same files again. */
export const RunDeliverySchema = z.strictObject({
  /** The persona's writes, all present when the run passed. */
  files: z.array(z.string()),
  /** File name -> SHA-256 in hex of its content when the run passed; absent in records of older versions. */
  digests: z.record(z.string(), z.string()).optional(),
  /** SHA-256 in hex of the feedback the run had; absent when it had none. */
  feedbackDigest: z.string().optional(),
});
export type RunDelivery = z.infer<typeof RunDeliverySchema>;

/**
 * What a persona run was asked beyond starting or repeating its stage's work. Only PersonaRuns
 * (engine/driver-persona-runs.ts) sets it, and a value set at the start of a run stays.
 * - chat: the run is a chat turn. Set at the start by PersonaRuns.chat.
 * - feedback: the run has feedback that no earlier delivery answers. Set at the start by PersonaRuns.run when its caller
 *   passes newFeedback.
 * - message: the run started with neither and took a message while live. Set by the channel PersonaRuns gives the runner.
 *
 * repeatedDelivery (engine/kept-outputs.ts) reads it: a run with a value and no delivery left its request unanswered, so
 * the persona's next run repeats no earlier delivery. A run with a delivery answered its request, whatever the value.
 */
export const NewInputSchema = z.enum(['chat', 'feedback', 'message']);
export type NewInput = z.infer<typeof NewInputSchema>;

export const RunRecordSchema = z.strictObject({
  runId: z.string(),
  stage: z.string(),
  kind: RunKindSchema,
  persona: z.string().optional(),
  /** Folder of the scope the run reviews; absent for every other run. */
  scope: z.string().optional(),
  /** Runs of a stage with several personas only: which round of that stage the run belongs to, from 1. */
  round: z.number().int().positive().optional(),
  runner: RunnerKindSchema.optional(),
  model: z.string().optional(),
  /** Present only when one was passed to the runner. */
  effort: z.string().optional(),
  /** claude session uuid or agy conversation_id; set as soon as it is known. */
  sessionId: z.string().optional(),
  startedAt: z.string(),
  endedAt: z.string().optional(),
  exitCode: z.number().int().nullable().optional(),
  verdict: z.enum(['pass', 'fail']).optional(),
  needsHuman: z.boolean().optional(),
  /** Milliseconds, max(0, Date.parse(endedAt) - Date.parse(startedAt)); written together with endedAt. */
  durationMs: z.number().int().nonnegative().optional(),
  ...RunUsageSchema.shape,
  /** SIZE signal parsed from this run. */
  size: TaskSizeSchema.optional(),
  /** RISK signal parsed from this run. */
  risk: RiskTierSchema.optional(),
  /** YES/NO signals that later stages' skipUnless read from this stage, upper-case name -> YES. */
  flags: z.record(z.string(), z.boolean()).optional(),
  /** Persona runs only; absent for a chat and for a run that did not pass. */
  delivery: RunDeliverySchema.optional(),
  /** Persona runs only; absent when the run was asked nothing new. */
  newInput: NewInputSchema.optional(),
  /** Persona runs only: the failure count that starts the escalation step the run launched on; absent when none applied. */
  escalatedAfter: z.number().int().positive().optional(),
  /** kind skipped only: why the stage did not run, e.g. 'size small is not in [large]'. */
  skipReason: z.string().optional(),
  /** Relative to the task folder, e.g. runs/<runId>.jsonl. Absent only for kind skipped. */
  logPath: z.string().optional(),
  /** Persona runs only: why the driver started a new session, then RunOutcome.note, e.g. why fac ended the process. */
  note: z.string().optional(),
  /** Persona runs on change tasks only: worktree HEAD sha when the run finished, for incremental re-reviews. */
  headRef: z.string().optional(),
});
export type RunRecord = z.infer<typeof RunRecordSchema>;

/** given: fac new --size (a signal never replaces it). signal: the latest SIZE: line from a persona run. */
export const SizeSourceSchema = z.enum(['given', 'signal']);
export type SizeSource = z.infer<typeof SizeSourceSchema>;

export const TaskSizingSchema = z.strictObject({ value: TaskSizeSchema, source: SizeSourceSchema });
export type TaskSizing = z.infer<typeof TaskSizingSchema>;

/** Who held or paused a task. The CLI cannot tell a person from a Claude session, so sessions pass `skill`. */
export const HoldSourceSchema = z.enum(['cli', 'tui', 'skill', 'queue']);
export type HoldSource = z.infer<typeof HoldSourceSchema>;

/** Who approved, replied to or answered a gate; the queue never does. */
export const GateSourceSchema = HoldSourceSchema.extract(['cli', 'tui', 'skill']);
export type GateSource = z.infer<typeof GateSourceSchema>;

/** One answered gate question; choices are canonical option labels (with " (Recommended)") or the Other text. */
export const AnsweredQuestionSchema = z.strictObject({
  id: z.string().min(1),
  question: z.string().min(1),
  choices: z.array(z.string().min(1)).min(1),
});
export type AnsweredQuestion = z.infer<typeof AnsweredQuestionSchema>;

export const HoldSchema = z.strictObject({
  source: HoldSourceSchema,
  /** Free text shown in the queue, e.g. "waits for design". */
  reason: z.string().min(1).optional(),
});
export type Hold = z.infer<typeof HoldSchema>;

/** A hold or pause attribution; the reason is trimmed and dropped when blank. */
export function holdOf(source: HoldSource, reason?: string): Hold {
  const trimmed = reason?.trim();

  return trimmed === undefined || trimmed === '' ? { source } : { source, reason: trimmed };
}

/** A stage's fail result, kept so `fac resume --from` can deliver it after the task blocks. */
export const StageFailureSchema = z.strictObject({
  /** Stage whose run failed. */
  stage: z.string(),
  /** StageResult.reason, e.g. 'command exited with code 1'. */
  reason: z.string(),
  /** StageResult.failureContext, e.g. the rebase conflict report. */
  context: z.string(),
});
export type StageFailure = z.infer<typeof StageFailureSchema>;

/** A rebase conflict sent the task back to onFail; the listed stages are skipped on the way forward. */
export const ConflictFixSchema = z.strictObject({
  /** Stage that hit the conflict, e.g. 'merge'. */
  stage: z.string(),
  /** The persona stages between onFail and the conflicting stage, in workflow order. */
  skips: z.array(z.string()).min(1),
});
export type ConflictFix = z.infer<typeof ConflictFixSchema>;

/** A rebase conflict whose fix has not landed yet; it keeps other tasks out of the stages with waitForConflicts. */
export const OpenConflictSchema = z.strictObject({
  /** Stage that first hit the conflict. */
  stage: z.string(),
  /** ISO time of the first conflict; a later one keeps it. */
  since: z.string(),
});
export type OpenConflict = z.infer<typeof OpenConflictSchema>;

/** Why the task ends with no change. While present, only cleanup runs, and it also deletes the branch. */
export const NoChangesSchema = z.strictObject({
  /** Persona name, or the source of `fac done` (cli, skill). */
  by: z.string().min(1),
  /** Stage the task was at when it was ended. */
  stage: z.string(),
  /** One line. */
  reason: z.string().min(1),
});
export type NoChanges = z.infer<typeof NoChangesSchema>;

export function noChangesNote({ by, stage, reason }: NoChanges): string {
  return `no change needed (${by} at ${stage}): ${reason}`;
}

export const TaskIdSchema = z.string().regex(/^T-\d{3,}$/);

export const TaskStackSchema = z.strictObject({
  /** The task below. */
  taskId: TaskIdSchema,
  /** Its branch; baseRef is a commit of it. */
  branch: z.string(),
  /** true: the task below is done or no longer a dependency, but this branch has not moved off it yet. */
  landed: z.boolean(),
});
export type TaskStack = z.infer<typeof TaskStackSchema>;

/** A ticket in another system, such as an issue tracker. */
export const TicketRefSchema = z.strictObject({
  /** Name of the ticket source, shown before the id, e.g. "Linear". */
  source: z.string().min(1),
  /** The ticket's own id, e.g. "ENG-123". */
  id: z.string().min(1),
  url: z.string().regex(/^https?:\/\/[\x21-\x7E]+$/),
});
export type TicketRef = z.infer<typeof TicketRefSchema>;

/** Present while brainstorm mode is on. */
export const BrainstormSchema = z.strictObject({
  /** Set before the task started: hold only once it has reached the workflow's stop stage. Absent: hold after the current run. */
  untilStop: z.literal(true).optional(),
  /** Present exactly while status is brainstorming. */
  held: z
    .strictObject({
      /** What ending does when nobody talked: move past the passed stage, open its gate, or run the stage. */
      next: z.enum(['advance', 'gate', 'run']),
      /** A message reached the task while it was held. */
      talked: z.boolean(),
      /** Why the last message to the held task's agent did not reach it; cleared by the next message. */
      deliveryFailure: z.string().min(1).optional(),
    })
    .optional(),
});
export type Brainstorm = z.infer<typeof BrainstormSchema>;
/** What a held task does once its brainstorm ends. */
export type HoldNext = NonNullable<Brainstorm['held']>['next'];

const TaskStateFieldsSchema = z.strictObject({
  id: TaskIdSchema,
  title: z.string(),
  kind: TaskKindSchema.default('change'),
  branch: z.string(),
  /** Relative to the main repo root, e.g. .factory/worktrees/T-001 */
  worktree: z.string(),
  /** Commit sha below the task's own commits: where the branch was cut, or what fac last moved it onto. */
  baseRef: z.string(),
  /** The branch below this one that baseRef is on. Absent: baseRef is on the workflow's base branch. */
  stack: TaskStackSchema.optional(),
  /** fac moved the branch or took it off its stack since a stage with an agent last passed, so no agent has seen its checks. */
  branchMoved: z.literal(true).optional(),
  stage: z.string(),
  status: TaskStatusSchema,
  /** false again after the branch moves to a newer base, so setup runs once more. */
  setupDone: z.boolean().default(false),
  /** stage name -> times it failed back to its onFail stage */
  loops: z.record(z.string(), z.number().int()).default({}),
  /** stage name -> rebase conflicts that sent it back to onFail since it last passed or the task resumed */
  conflictLoops: z.record(z.string(), z.number().int()).default({}),
  /** Times a failure sent the task back to an earlier stage since it was created or last resumed from blocked; rebase conflicts do not count. */
  cycles: z.number().int().default(0),
  /** Why the task is blocked/failed/paused, what the gate is waiting on, or noChangesNote of a task that needed none. */
  note: z.string().optional(),
  /** Awaiting a gate only: fac, not the stage's persona, holds the task there (for example a size cap or a proposed split); note says why. */
  gateHeldByFac: z.literal(true).optional(),
  /** Awaiting a gate only: the stage's beforeGate command failed or timed out; note ends with its reason. */
  beforeGateFailed: z.literal(true).optional(),
  /** Awaiting a gate only: file -> ContentId (git/git-service.ts) of each changed file that needs approval before the stage, which has not run, may start. */
  pathHold: z
    .strictObject({
      contents: z
        .record(z.string().min(1), z.string().min(1))
        .refine(contents => Object.keys(contents).length > 0, 'a path hold needs at least one file'),
    })
    .optional(),
  /** File -> ContentId (git/git-service.ts) a person approved at a path hold; kept for the life of the task. Absent = none. */
  approvedFiles: z.record(z.string().min(1), z.string().min(1)).optional(),
  /** Text a person sent for the next run of the current stage (a reply at the gate, or messages held for the next run). */
  pendingFeedback: z.string().optional(),
  /** Failure text fac wrote for the next run (a loop back, a retry, resume --from); never held, never noted at done. */
  failureFeedback: z.string().optional(),
  /**
   * Text for the next persona run: sent with a resume, or held by a stage with no personas; joins pendingFeedback when
   * the next persona stage runs.
   */
  heldFeedback: z.string().optional(),
  /** Stage whose gate got a reply, until the task waits at a gate again or leaves the stage; its skip rules do not apply. */
  repliedStage: z.string().optional(),
  /** The reply to repliedStage carried gate answers, so that stage's next pass goes past the gate. */
  repliedWithAnswers: z.literal(true).optional(),
  /** Latest fail result of a stage that has not passed since; cleared when that stage passes or on resume --from. */
  lastFailure: StageFailureSchema.optional(),
  /** Present from a rebase conflict until the task enters a stage it does not list, or a reply or resume --from. */
  conflictFix: ConflictFixSchema.optional(),
  /** Present from a rebase conflict until the task passes a stage with waitForConflicts. */
  openConflict: OpenConflictSchema.optional(),
  /** ISO time a StageHold first kept the task in awaiting_tasks at its stage; present only while one does. */
  heldSince: z.string().optional(),
  /** Stage -> active: its runs now fix a send-back on low effort; spent: it had its one low-effort fix. */
  lowEffortFixes: z.record(z.string(), z.enum(['active', 'spent'])).optional(),
  /** Stage with escalate -> times its work failed, in its own run or at a later stage; a resume keeps it. */
  stageFailures: z.record(z.string(), z.number().int().positive()).optional(),
  /** Cost of the task's runs, in US dollars, when a person last resumed it over limits.task; the limit counts from here. Absent = 0. */
  costLimitBaseUsd: z.number().nonnegative().optional(),
  /** Present once a persona or `fac done` ended the task; removed by a resume from an earlier stage. */
  noChanges: NoChangesSchema.optional(),
  /** Number of inbox.jsonl lines the driver has consumed. */
  inboxCursor: z.number().int().nonnegative().default(0),
  runs: z.array(RunRecordSchema).default([]),
  /** Absent: unsized, every stage runs. */
  size: TaskSizingSchema.optional(),
  /** Latest RISK signal from a persona run; absent = unscored. */
  risk: RiskTierSchema.optional(),
  /** Folders of the scopes the task touches, parents first, as of its last persona or command stage; absent = none. */
  scopes: z.array(z.string().min(1)).min(1).optional(),
  /** Fractional-index key (fractional-indexing package); compared by code point. Read only while the task is queued. */
  queueRank: z.string().min(1).optional(),
  /**
   * Task ids that must be done before this task starts from the queue and before it enters a stage with
   * waitForDependencies. A queued task may start earlier on the published branch of a sibling; see startBlockers.
   */
  dependsOn: z.array(TaskIdSchema).default([]),
  /** The task this one is a part of; it may since have been deleted. Siblings share it; their order is dependsOn. */
  parent: TaskIdSchema.optional(),
  /** File in the parent's task folder that `fac queue-parts` made this task from, e.g. part-2.md. */
  partFile: z.string().min(1).optional(),
  /** The ticket the task was made from. */
  ticket: TicketRefSchema.optional(),
  /** Present while the task is held in the queue; absent means eligible. */
  hold: HoldSchema.optional(),
  brainstorm: BrainstormSchema.optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Removes keys older fac versions wrote: approvedPaths, and pathHold.files (the keys of pathHold.contents). */
function withoutRetiredFields(raw: unknown): unknown {
  if (!isPlainObject(raw)) {
    return raw;
  }
  const { approvedPaths: _approvedPaths, ...rest } = raw;

  if (!isPlainObject(rest.pathHold)) {
    return rest;
  }
  const { files: _files, ...pathHold } = rest.pathHold;

  return { ...rest, pathHold };
}

export const TaskStateSchema = z.preprocess(
  withoutRetiredFields,
  TaskStateFieldsSchema.refine(task => task.repliedWithAnswers === undefined || task.repliedStage !== undefined, {
    message: 'repliedWithAnswers needs repliedStage',
    path: ['repliedWithAnswers'],
  })
);
export type TaskState = z.infer<typeof TaskStateSchema>;

/** The task without heldSince: no StageHold keeps it out of a stage any more. */
export function withoutHeldSince(task: TaskState): TaskState {
  if (task.heldSince === undefined) {
    return task;
  }
  const { heldSince: _since, ...rest } = task;

  return rest;
}

/** Whether task.note says why fac holds the gate or what went wrong before it, which the gate's questions do not. */
export function hasFacGateNote(task: Pick<TaskState, 'beforeGateFailed' | 'gateHeldByFac'>): boolean {
  return task.gateHeldByFac === true || task.beforeGateFailed === true;
}

/**
 * inbox.jsonl: the only channel from the TUI/CLI/skill to a driver. Append-only.
 * approve/reply carry the stage they target so a stale or doubled keypress cannot approve a later gate.
 */
export const InboxEventSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('message'), text: z.string().min(1), at: z.string() }),
  z.strictObject({
    type: z.literal('approve'),
    stage: z.string(),
    at: z.string(),
    source: GateSourceSchema.optional(),
  }),
  /** answers: set only by `answer`, and only when at least one question was answered. */
  z.strictObject({
    type: z.literal('reply'),
    stage: z.string(),
    text: z.string().min(1),
    at: z.string(),
    source: GateSourceSchema.optional(),
    answers: z.array(AnsweredQuestionSchema).min(1).optional(),
  }),
  /** tasks: the tasks made from the split the stage proposed, in queue order. Only TaskSplitter writes it. */
  z.strictObject({
    type: z.literal('split'),
    stage: z.string(),
    tasks: z.array(TaskIdSchema).min(1),
    at: z.string(),
    source: GateSourceSchema.optional(),
  }),
  z.strictObject({
    type: z.literal('pause'),
    at: z.string(),
    source: HoldSourceSchema.optional(),
    reason: z.string().min(1).optional(),
  }),
  z.strictObject({ type: z.literal('stop'), at: z.string() }),
  z.strictObject({
    type: z.literal('cancel'),
    at: z.string(),
    source: HoldSourceSchema,
    reason: z.string().min(1).optional(),
  }),
  /** Ends the task because it needs no change. */
  z.strictObject({
    type: z.literal('done'),
    at: z.string(),
    source: HoldSourceSchema,
    /** One line. */
    reason: z.string().min(1),
  }),
  /** from: the stage to re-enter (the current one or an earlier one); absent resumes the current stage. */
  z.strictObject({
    type: z.literal('resume'),
    from: z.string().min(1).optional(),
    /** What the person said with the resume, for the next agent run. */
    text: z.string().min(1).optional(),
    at: z.string(),
  }),
  z.strictObject({ type: z.literal('rename'), title: z.string().min(1), at: z.string() }),
  z.strictObject({ type: z.literal('brainstorm'), on: z.boolean(), at: z.string() }),
]);
export type InboxEvent = z.infer<typeof InboxEventSchema>;

/** Statuses where no driver needs to be running. */
export const RESTING_STATUSES: ReadonlySet<TaskStatus> = new Set([
  'awaiting_gate',
  'awaiting_tasks',
  'brainstorming',
  'paused',
  'blocked',
  'failed',
  'done',
  'cancelled',
  'split',
]);

/** Statuses in which `fac done` may end a task: it has begun and rests short of its end. */
export const ENDABLE_STATUSES: readonly TaskStatus[] = [
  'awaiting_gate',
  'brainstorming',
  'paused',
  'blocked',
  'failed',
];

/** Statuses a task may resume from, with or without --from. */
export const RESUMABLE_STATUSES: ReadonlySet<TaskStatus> = new Set(['paused', 'blocked', 'failed']);

/** A stopped task: blocked or failed, waiting for the person to say what to change and resume. */
export type StoppedStatus = Extract<TaskStatus, 'blocked' | 'failed'>;

export function isStopped(status: TaskStatus): status is StoppedStatus {
  return status === 'blocked' || status === 'failed';
}

/** No further stage will run; the task never returns to the queue or a driver. */
export const TERMINAL_STATUSES: ReadonlySet<TaskStatus> = new Set(['done', 'cancelled', 'split']);

/** How a task ends without being done; a task that depends on one waits forever. */
export const NEVER_DONE_STATUSES = ['cancelled', 'split'] as const satisfies readonly TaskStatus[];
export type NeverDoneStatus = (typeof NEVER_DONE_STATUSES)[number];

/** Open: neither done, cancelled nor split, whether it has started or not. */
export function isOpen(task: Pick<TaskState, 'status'>): boolean {
  return !TERMINAL_STATUSES.has(task.status);
}

/** Queued: ready and never driven. A task leaves the queue for good once a driver records a run. */
export function isQueued(task: Pick<TaskState, 'runs' | 'status'>): boolean {
  return task.status === 'ready' && task.runs.length === 0;
}
