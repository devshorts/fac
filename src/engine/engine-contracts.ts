import type {
  FactoryConfig,
  Persona,
  PersonaStage,
  RiskTier,
  SizeCap,
  Stage,
  TaskSize,
  Workflow,
} from '../config/schema.js';
import type { ChangeSet } from '../git/change-set.js';
import type { ContentId, WorktreeChanges } from '../git/git-service.js';
import type { FailedCheckRun } from '../github/branch-checks.js';
import type { OnboardingReview } from '../onboard/onboarding-review.js';
import type { FactoryPaths } from '../paths/factory-paths.js';
import type { QueueMove } from '../queue/task-queue.js';
import type { ChatLogParser, ToolCallParser } from '../runners/runner.js';
import type { DecisionEntry } from '../tasks/decision-log.js';
import type { GateAnswers, GateQuestions } from '../tasks/gate-questions.js';
import type { SplitProposal } from '../tasks/split-proposal.js';
import type { TaskFamily } from '../tasks/task-family.js';
import type { GateSource, Hold, HoldSource, InboxEvent, RunRecord, TaskState, TicketRef } from '../tasks/task-state.js';
import type { BoardPublishOutcome } from './app/board-publisher.js';
import type { StackLinkReport } from './app/stack-linker.js';
import type { SkippedScope } from './driver/checks/task-scopes.js';
import type { StartMode } from './driver/detached-driver-starter.js';
import type { TaskView } from './tasks/view/task-view.js';
import type { ResumeTarget } from './workflow/resume-target.js';

export type { ResumeTarget } from './workflow/resume-target.js';
export type { TaskView } from './tasks/view/task-view.js';

/** Outcome of executing one stage, fed to applyStageResult (engine/transitions/transitions.ts). */
export type StageResult =
  | {
      kind: 'pass';
      needsHuman?: boolean;
      /** Rendered Stage.gateNote; replaces the generic gate note when the task waits at its gate. */
      stageNote?: string;
      /** Extra sentence appended to the gate note when the task waits at its gate; ignored when it advances. */
      gateNote?: string;
      /** fac, not the stage's persona, holds the task at its gate (a size cap or a proposed split); gateNote says why. */
      gateHeldByFac?: true;
      /** The stage's beforeGate command failed or timed out; gateNote ends with its reason. */
      beforeGateFailed?: true;
    }
  | { kind: 'fail'; reason: string; failureContext: string }
  /** A command printed a `rebase conflict:` line (engine/driver/branches/rebase-conflict.ts) and exited non-zero. */
  | { kind: 'conflict'; reason: string; files: string[]; failureContext: string }
  /**
   * A failing command or an agent's final message gave a `BLOCKED:` line (engine/signals/blocked-report.ts), or the driver
   * refused a persona's NO_CHANGES (engine/driver/checks/no-change-check.ts).
   */
  | {
      kind: 'blocked';
      reason: string;
      failureContext: string;
      /** Replaces the note `<reason>; fix it, then fac resume <id>` when the reason already says what to do. */
      note?: string;
    }
  /** A persona's final message gave a `NO_CHANGES: YES` line (engine/signals/no-changes-line.ts). */
  | { kind: 'no-changes'; persona: string; reason: string }
  | { kind: 'error'; reason: string }
  | { kind: 'stopped' }
  /** The stage's run, or its task, reached a limit of the workflow (engine/driver/limits/run-limits.ts). */
  | { kind: 'limit'; note: string }
  /**
   * The stage did not run: the task changes these files, and no person approved their current content
   * (engine/driver/checks/path-rule-check.ts). contents has one entry per file.
   */
  | { kind: 'path-hold'; contents: Readonly<Record<string, ContentId>> } // one entry per held file
  /** The stage did not run; stageSkipReason (engine/workflow/stage-skip.ts) says why. */
  | { kind: 'skipped' };

/**
 * transitions.ts: pure. Rules:
 * error -> failed (note=reason), unless the stage escalates and stageFailures[stage] is below its last step: then
 *   stageFailures[stage]+1, same stage, status ready.
 * stopped -> paused (note "stopped by user").
 * fail + onFail -> loops[stage]+1; if > maxLoops -> blocked, else stage=onFail, status ready,
 *   failureFeedback = failureContext, pendingFeedback and conflictFix removed.
 * fail without onFail -> blocked (note=reason), unless the stage escalates and stageFailures[stage] is below its last
 *   step: then stageFailures[stage]+1, same stage, status ready, failureFeedback = failureContext, pendingFeedback removed,
 *   cycles unchanged.
 * fail that goes back to onFail -> stageFailures[onFail]+1 when that stage escalates; a conflict never counts.
 * fail that would go back to onFail -> cycles+1; when cycles already equals workflow.maxCycles -> blocked
 *   instead, note `<reason> (already sent back <n> times, the maxCycles limit)`. A conflict leaves cycles unchanged.
 * conflict + onFail -> conflictLoops[stage]+1, loops unchanged; if > conflictLoops -> blocked, note
 *   `rebase conflict persisted after <n> attempts; conflicting files: <files joined by ", ">`, else stage=onFail,
 *   status ready, failureFeedback = failureContext, pendingFeedback removed, and conflictFix = { stage, skips: the
 *   persona stages without a human gate after onFail and before this one }, absent when skips is empty.
 * conflict that goes back to onFail -> lowEffortFixes[onFail] = active whenever its fixWith selects low-effort for
 *   conflict (even after an earlier fix).
 * fail that goes back to onFail -> lowEffortFixes[onFail] = active when it had no entry and its fixWith selects
 *   low-effort for failure, spent when it had one.
 * conflict without onFail -> blocked (note=reason).
 * pendingFeedback holds only a person's text (reply, a reply at a path hold, messages held for the next run);
 *   failureFeedback holds only text fac wrote (fail, conflict, a retry, resume(from)). A persona run reads
 *   runFeedback: failureFeedback, then pendingFeedback.
 * fail and conflict at a stage with no personas -> pendingFeedback first joins heldFeedback (heldFeedback, then text);
 *   failureFeedback is never held.
 * conflict (every branch) -> openConflict = { stage, since: now } when it has none and this stage or a later one has
 *   waitForConflicts; pass or skipped at a stage with waitForConflicts removes it.
 * blocked -> blocked whatever onFail says, note result.note or `<reason>; fix it, then fac resume <id>`; loops,
 *   conflictLoops, cycles, pendingFeedback, failureFeedback and conflictFix are unchanged.
 * limit -> blocked whatever onFail and escalate say (note=result.note); every counter, lastFailure, pendingFeedback,
 *   failureFeedback and conflictFix are unchanged.
 * no-changes -> noChanges = { by: persona, stage, reason }, note `no change needed (<by> at <stage>): <reason>`,
 *   pendingFeedback/failureFeedback/heldFeedback/conflictFix/lastFailure removed, then next stage (status ready) or
 *   done when last; ignores the gate.
 * fail, conflict and blocked (every branch) -> lastFailure = { stage, reason, context: failureContext }.
 * pass -> clears lastFailure when lastFailure.stage === stage.
 * pass at a stage with no personas -> pendingFeedback joins heldFeedback before the gate or the move; a persona
 *   stage's pass drops it. Every pass drops failureFeedback.
 * pass -> gate auto: next stage (status ready) or done when last; gate human: awaiting_gate;
 *   gate if-needed: awaiting_gate when needsHuman !== false, else like auto. When the task waits, the note is
 *   result.stageNote, or `Approve or reply to continue past "<stage>"` without one, and gains result.gateNote on
 *   the same line, after ". ".
 * skipped -> next stage (status ready) or done when last; ignores the gate; keeps note, pendingFeedback, failureFeedback and
 *   loops.
 * path-hold -> awaiting_gate at the same stage, pathHold = { contents }, gateHeldByFac, note `Changes files that need a human:
 *   <sorted keys of contents joined by ", ">. Approve to go on with "<stage>"`, plus `, or reply to send it back to "<onFail>"` when the
 *   stage has one; every counter, lastFailure, pendingFeedback, failureFeedback, repliedStage and repliedWithAnswers are
 *   unchanged.
 * pass or skipped that moves to the next stage -> keeps conflictFix while that stage comes before conflictFix.stage,
 *   else removes it.
 * a stage the task leaves, to the next stage, back to onFail or to done -> its active lowEffortFixes entry becomes spent.
 * done with noChanges set -> note as for no-changes.
 * done without noChanges and with heldFeedback or pendingFeedback -> note
 *   undeliveredFeedbackNote(joinTexts([heldFeedback, pendingFeedback])); failureFeedback is never noted.
 * pass, skipped and no-changes, and a fail or conflict that goes back to onFail -> repliedStage and repliedWithAnswers
 *   removed; error, stopped, blocked and limit keep them; a retry of the same stage keeps repliedStage and removes
 *   repliedWithAnswers.
 * brainstorm mode on (task.brainstorm) and the rules above give ready or awaiting_gate:
 *   pass or no-changes, untilStop absent or the stop reached -> brainstorming at the stage that ran, everything else as
 *   those rules left it, brainstorm = { held: { next: 'gate' for awaiting_gate, else 'advance', talked: false } }.
 *   fail, conflict or error, untilStop absent -> brainstorming with held.next 'run'; stage and failureFeedback as above.
 *   skipped and path-hold never hold. The stop is reached at or past brainstormStopIndex, or when the task skips every
 *   stage up to it.
 * done -> brainstorm removed.
 * Always sets updatedAt=now. pass clears pendingFeedback (held first at a stage with no personas) and
 * failureFeedback, and sets conflictLoops[stage] to 0.
 */
export type ApplyStageResult = (input: {
  task: TaskState;
  workflow: Workflow;
  result: StageResult;
  now: string;
}) => TaskState;

/** Who hears a message: the agent that updates the brief, or the one of the current stage. */
export type SayTarget = 'brief' | 'stage';

export interface DriveOutcome {
  task: TaskState;
  /** Why the start policy failed after the task rested; the drive itself still succeeded. */
  startFailure?: string;
}

/** What the driver must do after an inbox event is applied. */
export type InboxEffect =
  | { kind: 'none' }
  /** Resume the session of each persona in the current stage's latest round with runFeedback, then re-evaluate the gate. */
  | { kind: 'revise' }
  /** Resume each session of the current stage's latest round with this text; state unchanged afterwards. */
  | { kind: 'chat'; text: string };

/**
 * transitions.ts: pure. Applied only while no stage is running (messages during a run go through RunChannel).
 * approve(stage): if awaiting_gate and stage === task.stage -> advance like a passing auto gate, but pendingFeedback
 *   (messages held at the gate) and failureFeedback stay for the next agent run; a stage with no personas that runs next moves it to
 *   heldFeedback (see pass and fail), and a task that ends done notes it; else ignored.
 * approve(stage) with pathHold: if awaiting_gate and stage === task.stage -> ready at the same stage, approvedFiles gains
 *   pathHold.contents, note, pathHold and gateHeldByFac removed, repliedStage and repliedWithAnswers kept;
 *   the driver checks the branch again before the stage runs.
 * split(stage,tasks): if awaiting_gate and stage === task.stage -> split, note `split into <tasks joined by ", ">`,
 *   pendingFeedback, failureFeedback, heldFeedback, gateHeldByFac, pathHold, beforeGateFailed and repliedStage
 *   dropped; else ignored.
 * reply(stage,text): if awaiting_gate and stage matches -> status ready, pendingFeedback = pendingFeedback, then text,
 *   repliedStage = stage, conflictFix removed, the stage's active lowEffortFixes entry becomes spent, effect revise; else
 *   ignored. With answers it also sets repliedWithAnswers, kept and dropped with repliedStage; while both are set for
 *   the current stage, a pass without gateHeldByFac advances past the gate.
 * reply(stage,text) with pathHold: if awaiting_gate, stage matches and the stage has onFail -> stage=onFail, ready,
 *   pendingFeedback = pendingFeedback, then text, loops[s]=conflictLoops[s]=0 for stagesBetween(onFail, task.stage),
 *   cycles unchanged, note/pathHold/gateHeldByFac/conflictFix/lastFailure removed, the held stage's active
 *   lowEffortFixes entry becomes spent, effect none; else ignored.
 * message(text): any status -> effect chat, state unchanged; a gate stays open. While brainstorming, held.talked = true
 *   and held.deliveryFailure removed.
 * pause: ready|running|awaiting_tasks -> paused, heldSince removed, repliedStage kept. stop: same as pause.
 * resume: paused|blocked|failed -> ready, note cleared, loops[stage] and conflictLoops[stage] reset to 0, cycles reset
 *   to 0 when it was blocked, conflictFix, openConflict, lowEffortFixes and repliedStage kept. Ignored otherwise; on
 *   ready or running it only asks for a driver (queue/slot-wait.ts).
 * resume(from): paused|blocked|failed and resumeFromProblem undefined -> stage=from, ready, note/lastFailure/
 *   pendingFeedback/failureFeedback/conflictFix removed, openConflict kept, loops[s]=conflictLoops[s]=0 for
 *   stagesBetween(from, task.stage),
 *   cycles reset to 0 when it was blocked, an active lowEffortFixes[task.stage] becomes spent,
 *   failureFeedback = `The "<stage>" stage failed: <reason>\n\n<context>` when lastFailure.stage === task.stage (the
 *   stage before the move back to from). noChanges and repliedStage are removed unless from === task.stage;
 *   repliedWithAnswers is always removed. Invalid from
 *   or other status: ignored.
 * resume(text) and resume(from,text): heldFeedback = heldFeedback, then text, also when the resume itself is ignored.
 * resume and resume(from) of a task that has reached limits.task -> costLimitBaseUsd = the cost of its runs so far.
 * cancel: any status except done|cancelled|split -> cancelled, note `cancelled by <source>[: <reason>]`, pendingFeedback,
 *   failureFeedback, heldFeedback, heldSince, repliedStage, pathHold and brainstorm dropped. Ignored on done, cancelled and split.
 * done(source,reason): awaiting_gate|brainstorming|paused|blocked|failed -> ready with noChanges and note set and
 *   pendingFeedback/failureFeedback/heldFeedback/gateHeldByFac/pathHold/beforeGateFailed/repliedStage/conflictFix/
 *   lastFailure/brainstorm removed, as for a no-changes result; from awaiting_gate, or brainstorming with held.next gate or advance, at the
 *   next stage, else at the same one, which is then skipped. Ignored otherwise.
 * rename(title): any status -> title set, effect none.
 * brainstorm(on): awaiting_gate -> brainstorming, held.next 'gate', note and gate markers kept; ready with runs or
 *   awaiting_tasks -> brainstorming, held.next 'run', heldSince removed; queued -> brainstorm = { untilStop: true };
 *   running|paused|blocked|failed -> brainstorm = {}, status kept. Ignored when the mode is on, and on done, cancelled
 *   and split.
 * brainstorm(off): not held -> brainstorm removed. Held, talked and the stage has a session -> brainstorm and noChanges
 *   removed, then as a reply with brainstormWrapUp(task, held.next), effect revise. Held otherwise -> brainstorm
 *   removed, pendingFeedback and failureFeedback kept, and by held.next: gate -> awaiting_gate, advance -> next
 *   stage, run -> ready. Ignored when the mode is off.
 * Ignored events still return {task with updatedAt unchanged, effect none}.
 */
export type ApplyInboxEvent = (input: { task: TaskState; workflow: Workflow; event: InboxEvent; now: string }) => {
  task: TaskState;
  effect: InboxEffect;
};

/** prompt.ts: pure. Builds the persona prompt for one run. */
export interface PromptInput {
  persona: Persona;
  stage: Pick<Stage, 'description' | 'gate' | 'name'> & Pick<PersonaStage, 'proposesSplit'>;
  task: TaskState;
  /** Absolute task folder. */
  taskDir: string;
  /** Absolute worktree path. */
  worktree: string;
  /** Read-file existence, name -> exists. */
  readsPresent: ReadonlyMap<string, boolean>;
  config: Pick<FactoryConfig, 'contextDocs' | 'localNotes'>;
  /** FAC_* variables, shown to the persona as facts. */
  env: Readonly<Record<string, string>>;
  /** Task-folder file the persona writes its gate questions to. */
  gateFile: string;
  /** Present when the stage caps the planned size; shown only to a persona that writes sizeCap.file. */
  sizeCap?: SizeCap;
  /** Human feedback or failure context to act on in this run. */
  feedback?: string;
  /** Absent for a task without a parent. */
  family?: TaskFamily;
  /** Present on a scope run: renders the "Scope review" section of the first message. */
  scopeReview?: ScopeReview;
}

export interface ScopeReview {
  folder: string;
  notes: string;
  /** Persona writes the run must not write. */
  leftOut: readonly string[];
}

export interface BuiltPrompt {
  systemPrompt: string;
  firstMessage: string;
}

export type BuildPrompt = (input: PromptInput) => BuiltPrompt;

export interface ParsedSignals {
  verdict?: 'fail' | 'pass';
  needsHuman?: boolean;
  /** Last `SIZE: SMALL|MEDIUM|LARGE`. */
  size?: TaskSize;
  /** Last `RISK: LOW|MEDIUM|HIGH`. */
  risk?: RiskTier;
  /** Last `<NAME>: YES|NO` for each requested name; present only when at least one was found. */
  flags?: Record<string, boolean>;
  /** Present only when the last turn's last line that starts with `NO_CHANGES:` says YES. */
  noChanges?: { reason: string };
}

/**
 * signals.ts: pure. Last `VERDICT: PASS|FAIL`, `NEEDS_HUMAN: YES|NO`, `SIZE: SMALL|MEDIUM|LARGE`,
 * `RISK: LOW|MEDIUM|HIGH` and `<NAME>: YES|NO` for each of flagNames, across all turns (case-insensitive).
 * `NO_CHANGES: YES` counts only at the start of a line of the last turn, because it ends the task and an agent may
 * quote it.
 */
export type ParseSignals = (turnTexts: readonly string[], flagNames?: readonly string[]) => ParsedSignals;

/** command-env.ts: pure. FAC_TASK_ID, FAC_TASK_TITLE, FAC_TASK_DIR, FAC_BRANCH, FAC_BASE_BRANCH (the branch below while
 * the task is stacked, else workflow.baseBranch), FAC_BASE_REF, FAC_BRANCH_MOVED ('true' while task.branchMoved, or ''),
 * FAC_WORKTREE, FAC_REPO_ROOT, FAC_CLI (cliArgv sh-quoted), FAC_SETUP (workflow.setup, or ''), FAC_CHECK_RUNS_SCOPES ('true' when FAC_VAR_CHECK ends with
 * `fac check-scopes <id>`, or ''), plus
 * FAC_VAR_<UPPER_SNAKE> for each workflow var. All paths absolute. */
export type BuildCommandEnv = (input: {
  task: TaskState;
  workflow: Workflow;
  paths: FactoryPaths;
  /** argv prefix that runs this fac, e.g. [process.execPath, cliPath]. Non-empty. */
  cliArgv: readonly string[];
  /** FAC_VAR_CHECK also runs `fac check-scopes <id>`, after vars.check, and FAC_CHECK_RUNS_SCOPES is 'true'.
   * Absent = false. */
  scopeChecks?: boolean;
}) => Record<string, string>;

export interface NewTaskInput {
  /** Absent: derived from `brief` by deriveTaskTitle. */
  title?: string;
  brief: string;
  /** Present: the task joins the queue held and never auto-starts until released. */
  hold?: Hold;
  /** The task holds for a talk once it has passed the workflow's brainstorm stop. */
  brainstorm?: true;
  /**
   * Task ids that must be done before the new task may start. The last open one may instead have published its branch when
   * both have the same parent.
   */
  after: readonly string[];
  size?: TaskSize;
  /** Id of an existing task, in any status, that the new task is a part of. Adds no dependency. */
  parent?: string;
  /** File in the parent's task folder that the new task is made from. */
  partFile?: string;
  /** The ticket the new task is made from. */
  ticket?: TicketRef;
}

export interface NewTaskResult {
  task: TaskState;
  /** True when the start policy started the new task at once. */
  started: boolean;
}

export interface SplitReport {
  taskId: string;
  /** In queue order. */
  created: { key: string; taskId: string; title: string; dependsOn: string[] }[];
  /** Ids of the tasks the start policy started, new or not. */
  started: string[];
  /** One message per step that failed after the split was recorded, each with how to finish it; [] when none did. */
  unfinished: string[];
  /** Why the worktree of the split task was not removed; absent when it is gone. */
  worktreeKept?: string;
}

export interface QueuedPart {
  /** Part file in the task folder, e.g. "part-2.md". */
  file: string;
  /** Task made from the file. */
  taskId: string;
  /** Id of the task it waits for. */
  after: string;
  /** False when an earlier call made the task. */
  created: boolean;
  /** Why the new task stayed at the bottom of the queue. */
  moveFailure?: string;
  /** Why starting queued tasks failed after the new task was saved; the task itself is queued. */
  startFailure?: string;
}

export interface QueuedTaskView {
  /** 1-based place in the queue. */
  position: number;
  view: TaskView;
  /** Dependency ids that are not done yet. */
  waitsFor: string[];
  hold?: Hold;
}

export interface PauseInput {
  source: HoldSource;
  reason?: string;
}

export interface ResumeOptions {
  /** Stage to re-enter: the current stage or an earlier one the task's size runs. Absent: resume the current stage. */
  from?: string;
  /** For the next agent run. Throws FactoryError when blank, or when the task is not paused, blocked or failed. */
  text?: string;
}

export interface ForceRunOptions {
  /**
   * Start a queued task although a task it depends on is not done. It still waits at a stage with waitForDependencies.
   * Default false.
   */
  ignoreDependencies?: boolean;
}

export interface DriveOptions {
  /** Default 'at-once'. */
  mode?: StartMode;
}

/**
 * started: a driver was started for the task or is alive. That driver may still find no free slot and yield its turn,
 * so the task can wait after all. waits: the task goes on once a slot is free and its turn comes.
 */
export type StartOutcome = 'started' | 'waits';

/** settles: the reply carried answers, so a passing revision goes past the gate. */
export interface AnswerResult {
  outcome: StartOutcome;
  settles: boolean;
}

export interface CancelInput {
  source: HoldSource;
  reason?: string;
}

export interface DoneInput {
  source: HoldSource;
  /** Recorded trimmed and on one line; a blank one throws FactoryError. */
  reason: string;
}

/** The steps of a cancel, in the order it runs them. */
export type CancelStep = 'branch' | 'driver' | 'pull-request' | 'queue' | 'remote-branch' | 'status' | 'worktree';

export interface CancelStepResult {
  step: CancelStep;
  /** skipped: nothing to do, e.g. no driver was running or an earlier cancel already did it. */
  outcome: 'done' | 'failed' | 'skipped';
  /** One line, e.g. "closed PR #23". */
  detail: string;
}

export interface CancelReport {
  taskId: string;
  steps: CancelStepResult[];
  /** True when any step failed. */
  failed: boolean;
}

export interface RenameReport {
  taskId: string;
  /** Trimmed. */
  title: string;
  /** Absent when there is no PR, or it is closed or merged. A failure without a number is a failed lookup. */
  pullRequest?: { number: number; outcome: 'renamed' } | { number?: number; outcome: 'failed'; reason: string };
}

export interface DeleteReport {
  /** Local branch the deleted task leaves behind; undefined when it is already gone. */
  keptBranch: string | undefined;
}

/** What a cancel would remove right now. */
export interface CancelPreview {
  taskId: string;
  worktree: boolean;
  branch: boolean;
  /** Number of the open PR; absent when there is none or the lookup fails. */
  pullRequest?: number;
}

/** factory-app.ts: the facade the CLI, TUI and skill use. Every mutating call appends to the inbox and then
 * starts a driver; a task that was answered or resumed gets one only once a slot is free. Throws FactoryError (engine/errors.ts) with a human-readable message. */
export interface BaseBranchFailure {
  branch: string;
  run: FailedCheckRun;
  /** Behind the newest commit on the branch; it may not be the cause. */
  lastMerged: { kind: 'task'; taskId: string; title: string } | { kind: 'commit'; commit: string };
}

/** A conversation with a persona outside any task. One send at a time. */
export interface PersonaChat {
  /**
   * The agent's final text. The first call starts a session, later ones resume it. Throws FactoryError when the run
   * fails, is stopped, or ends without a session or text; the message of a failed run names the log.
   */
  send(text: string): Promise<string>;
  /** Kills the running agent, if any, and resolves once send has settled. */
  stop(): Promise<void>;
}

export interface PersonaChatOptions {
  /** Absolute; the agent's cwd, created when missing. Holds log.jsonl, replaced by each new chat. */
  readonly dir: string;
  readonly sessionName: string;
}

export interface ScopeCheckPlan {
  /** Absolute; where every command runs. */
  checkout: string;
  /** FAC_* variables, with FAC_WORKTREE = checkout and FAC_VAR_CHECK = the root check alone. */
  env: Record<string, string>;
  checks: ReadonlyArray<{ scope: string; command: string }>;
  /** Scopes left out because their file is invalid and unchanged by the task. */
  skipped: readonly SkippedScope[];
}

export interface FactoryAppApi {
  readonly paths: FactoryPaths;
  readonly config: FactoryConfig;
  listTasks(): TaskView[];
  getTask(taskId: string): TaskView;
  /**
   * Allocates id, creates branch + worktree, writes brief.md, state ready at first stage, ranked at the bottom of
   * the queue. Then applies the start policy, which starts the task only when a slot is free and it is eligible.
   * size, when given, is stored as { value: size, source: 'given' }; without it the task is unsized until a SIZE signal.
   */
  newTask(input: NewTaskInput): NewTaskResult;
  /**
   * Creates an onboard task titled "Onboard fac to this repo": worktree from HEAD, brief.md, a copy of .factory/
   * without tasks/ and worktrees/ in current/, state ready at the scan stage, queued like newTask: held when hold,
   * otherwise started by the start policy. Throws FactoryError when personas/onboarder.yaml is missing, when HEAD
   * has no commit, or when another onboard task is ready, running, awaiting_gate, awaiting_tasks,
   * brainstorming or paused (the message names it).
   */
  startOnboarding(input: { hold?: Hold }): NewTaskResult;
  /**
   * Like reply and answer, records the event and applies the start policy, so the task goes on only once a slot is free.
   * All three throw FactoryError for a task that was answered already and waits for one.
   */
  approve(taskId: string, source: GateSource): StartOutcome;
  /** Throws FactoryError when path rules hold the task before a stage without onFail, because no stage would get the text. */
  reply(taskId: string, text: string, source: GateSource): StartOutcome;
  /**
   * The split proposed at the gate the task waits on. Throws FactoryError when the task is not at the gate of a
   * proposesSplit stage, has an unread inbox event or has no valid split.
   */
  proposedSplit(taskId: string): SplitProposal;
  /**
   * Accepts the split proposed at the gate: creates its tasks in the task's place in the queue, makes the tasks that
   * wait for the task wait for them instead, ends the task as split and applies the start policy. Throws FactoryError,
   * with nothing created, when proposedSplit does, when the task has a live driver or when one task cannot be created.
   */
  split(taskId: string, source: GateSource): SplitReport;
  /** The gate.json of the gate the task waits on. Throws a one-line FactoryError when the task is not awaiting_gate
   * or gate.json is missing, invalid or for another stage; the message names the stage's markdown files. */
  gateQuestions(taskId: string): GateQuestions;
  /**
   * What an onboard task proposes: proposal.json, check-trials.json, and a diff of each draft that differs from
   * current/ (git colors when color). Any status. undefined for a change task.
   */
  onboardingReview(taskId: string, options: { color: boolean }): OnboardingReview | undefined;
  /**
   * Resolves answers against gateQuestions(taskId) and sends them as a reply with the same text `fac reply` would
   * get. The reply event carries the resolved answers when at least one question was answered, and then settles is
   * true.
   */
  answer(taskId: string, answers: GateAnswers, source: GateSource): AnswerResult;
  /**
   * Sends a message: to the agent that updates the brief while a change task is queued, else to the agent of the
   * current stage. Throws FactoryError when nothing would hear it, or when the brief agent's persona is missing.
   */
  say(taskId: string, text: string): SayTarget;
  /**
   * Runs the brief updates of a queued task in this process, then applies the start policy unless a signal interrupted
   * it or a cancel waits, which applies the policy itself.
   */
  updateBrief(taskId: string): Promise<void>;
  /**
   * Validates url (parseArtifactUrl), writes artifact.json, and sets artifact.published in gate.json when gate.json
   * reads ok for task.stage and has `artifact`. Any status. Throws FactoryError "No task <id>" for an unknown task.
   * Returns the stage whose gate.json it updated, or undefined when it left gate.json alone.
   */
  recordArtifact(taskId: string, url: string): string | undefined;
  /**
   * Publishes the current gate's boards with claude and records the canvas (recordArtifact). noBoards when gate.json
   * has no artifact. Kills claude on SIGTERM/SIGINT. Throws FactoryError "No task <id>" for an unknown task.
   */
  publishBoards(taskId: string): Promise<BoardPublishOutcome>;
  /** The pull request body the pr stage posts (buildPrBody over readPrBodySources). Throws FactoryError
   * "No task <id>" for an unknown task, and when the folder has neither pr-description.md nor brief.md. */
  prBody(taskId: string): string;
  /**
   * Links the open pull requests of the task's stack on GitHub, bottom to top, and names the stack in each description.
   * A failure is part of the report. Rejects with FactoryError only for an unknown task.
   */
  linkStack(taskId: string): Promise<StackLinkReport>;
  /**
   * Makes one task per file of the task folder that has content, in order, at the top of the queue: the first waits for
   * the task, each later one for the one before it. The first line of a file is the title. A file that already has a
   * task makes no second one. Throws FactoryError for an unknown task and for a file that cannot become a task.
   */
  queueParts(taskId: string, files: readonly string[]): QueuedPart[];
  /**
   * The checks of every scope the task touches: the changes come from its worktree, the scope files from the checkout
   * that holds cwd. Throws FactoryError for an unknown task, and FactoryConfigError for a scope the task made invalid.
   */
  scopeChecks(taskId: string, cwd: string): Promise<ScopeCheckPlan>;
  /** Records who paused the task and why; the driver writes both into the task's note. */
  pause(taskId: string, input: PauseInput): void;
  stop(taskId: string): void;
  /**
   * Puts a task back in line and applies the start policy: continues a paused, blocked or failed task, or a started one
   * whose driver died, once a slot is free, and releases the hold of a queued one, which keeps its place. Throws
   * FactoryError for a queued or awaiting_tasks task with an open dependency, and for one that a StageHold keeps in
   * awaiting_tasks. With from, sends a paused, blocked or failed task with no live driver back to that stage; throws
   * FactoryError before writing when it may not. On a task that already waits for a slot, from and text throw
   * FactoryError, and a plain resume writes nothing.
   */
  resume(taskId: string, options?: ResumeOptions): StartOutcome;
  /**
   * Starts a driver at once, ignoring maxParallel, the queue order and a hold: for a queued task, a started one without
   * a driver, one that waits for a slot, and a paused, blocked or failed one, which it resumes. Throws FactoryError for
   * a live driver, an unanswered gate, any other status, a StageHold, and an open dependency as resume does, unless
   * ignoreDependencies is set for a queued task.
   */
  forceRun(taskId: string, options?: ForceRunOptions): void;
  /** Queued tasks in the order fac will start them. */
  queue(): QueuedTaskView[];
  /** Queued tasks only. Like every queue write, applies the start policy at the end and returns the ids it started. */
  moveQueued(taskId: string, move: QueueMove): string[];
  /** Any task that is not done, cancelled or split, also while its agent works. A started task goes on up to the next
   * stage with waitForDependencies that it has not begun, and waits there in awaiting_tasks; a workflow with no such
   * stage never holds it. Throws FactoryError once the last such stage has begun. */
  addDependency(taskId: string, dependencyId: string): string[];
  /** The same tasks as addDependency; dependencyId may be cancelled or unknown. */
  removeDependency(taskId: string, dependencyId: string): string[];
  /**
   * Turns brainstorm mode on or off; never starts a queued task. Throws FactoryError for an unknown id, a done, cancelled
   * or split task, or `on: false` when the mode is off and no driver runs. A live driver applies it later, and ignores
   * it when the task has been held or ended in between.
   */
  setBrainstorm(taskId: string, on: boolean): void;
  /** Queued tasks only; undefined releases the hold. */
  setHold(taskId: string, hold: Hold | undefined): string[];
  /** Applies the start policy, starts the drivers, returns the started ids. */
  startQueued(): string[];
  /** Removes the worktree (branch kept). Refuses while a driver is alive or a brief update runs. */
  clean(taskId: string, options: { force: boolean }): void;
  /**
   * Stops a live driver (through the inbox, like stop), marks the task cancelled, drops it from its queued
   * dependents, force-removes the worktree and local branch, closes the open PR and deletes the remote branch. The
   * queue step names the started tasks that still wait for it and the command that releases each. Steps after the
   * status report failures instead of throwing; a rerun on a cancelled task repeats only unfinished steps.
   * Throws FactoryError for done and split tasks, or when the driver does not exit within CANCEL_DRIVER_WAIT_MS.
   */
  cancel(taskId: string, input: CancelInput): Promise<CancelReport>;
  /**
   * Ends an awaiting_gate, brainstorming, paused, blocked or failed task as done because it needs no change: appends a `done` event and
   * starts a driver, which skips to cleanup. Throws FactoryError, and writes nothing, for a blank reason, a live driver,
   * another status, a task that waits for a slot, an open PR, commits on the branch, uncommitted changes, or a failed PR lookup.
   */
  done(taskId: string, input: DoneInput): Promise<void>;
  /** What cancel would remove; throws the same FactoryError as cancel for done and split tasks. */
  previewCancel(taskId: string): Promise<CancelPreview>;
  /**
   * Any status; never starts a queued task. Resolves once state.yaml holds the title. Throws FactoryError for a blank
   * title, an unknown id, or a live driver that has not applied the title within 60 s. A failed PR lookup or edit is
   * reported.
   */
  rename(taskId: string, title: string): Promise<RenameReport>;
  /**
   * Removes .factory/tasks/<id>/. Allowed when cancelled, done or split, no driver is alive and the worktree is gone; else
   * FactoryError. Also refuses a cancelled task that a started task still waits for. The local branch stays, and a new
   * task that takes the freed id and the same title cannot reuse it.
   */
  deleteTask(taskId: string): DeleteReport;
  /**
   * Removes every done task that last changed more than workflow.pruneAfterDays days ago, as deleteTask does, and returns
   * the removed ids in id order; [] when the setting is absent. Skips a task that deleteTask would refuse or that cannot
   * be removed. Does not start the queue: call startQueued next.
   */
  pruneDoneTasks(): string[];
  /** Spawns `fac drive <id>` detached unless a live driver holds the lock; ignores maxParallel. */
  ensureDriver(taskId: string): void;
  /**
   * The task worktree's changes: committed since the closest commit shared with the base branch or task.baseRef
   * (task.baseRef alone for onboard tasks and for tasks stacked on another branch), and uncommitted, untracked files
   * included. undefined when the worktree is gone. Rejects with GitError.
   */
  worktreeChanges(taskId: string): Promise<WorktreeChanges | undefined>;
  /**
   * The files the task changed with their diffs, committed and uncommitted. Reads the kept branch when the worktree
   * is gone. Rejects with FactoryError for an unknown task, and with GitError.
   */
  changeSet(taskId: string): Promise<ChangeSet>;
  /** The commit checked out in the task worktree. undefined when the worktree is gone. */
  worktreeHead(taskId: string): string | undefined;
  /** The base branch's newest failed check run and what merged last; undefined when it passes or gh cannot say. */
  baseBranchFailure(): Promise<BaseBranchFailure | undefined>;
  /** Interactive resume for the latest run with a session id. Undefined when none. */
  resumeTarget(taskId: string): ResumeTarget | undefined;
  /** Human-readable line for a raw run log line of the given run. */
  formatLogLine(run: RunRecord, raw: string): string | undefined;
  /** Every inbox.jsonl event of the task, oldest first, whether or not a driver consumed it. */
  inboxEvents(taskId: string): InboxEvent[];
  /** The task's decisions, oldest first. Throws FactoryError "No task <id>" for an unknown id. */
  decisionLog(taskId: string): DecisionEntry[];
  /** Every task's decisions, newest first; newestFirst (tasks/decision-log.ts) orders ties. */
  allDecisions(): DecisionEntry[];
  /** A fresh chat parser for the raw log of an agent run; undefined for runs without a runner (commands, setup). */
  chatParser(run: RunRecord): ChatLogParser | undefined;
  /** A fresh tool-call parser for the raw log of an agent run; undefined for runs without a runner. */
  toolCallParser(run: RunRecord): ToolCallParser | undefined;
  /** Runs the driver loop in this process until the task rests, then applies the start policy unless a signal interrupted it. */
  drive(taskId: string, options?: DriveOptions): Promise<DriveOutcome>;
  /**
   * Returns at once unless the task rests because of a StageHold. Else applies the start policy now and every 10 s, so
   * that any held task that may start does, until no StageHold keeps this one out or another driver took it.
   */
  startWhenReleased(taskId: string): Promise<void>;
  /** Starts no agent until the first send. The persona gets its own prompt only: no context docs and no local notes. */
  openPersonaChat(persona: Persona, options: PersonaChatOptions): PersonaChat;
}
