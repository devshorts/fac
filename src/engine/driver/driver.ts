import type { FactoryConfig, RunnerKind } from '../../config/schema.js';
import type { RuntimeEnv } from '../../env/runtime-env.js';
import type { TimerScheduler } from '../../env/timer-scheduler.js';
import type { GitService } from '../../git/git-service.js';
import type { PullRequestService } from '../../github/pull-request-service.js';
import type { FactoryPaths } from '../../paths/factory-paths.js';
import type { ProcessLauncher, ShellRunner } from '../../process/process-launcher.js';
import type { AgentRunner, ResumeFailure } from '../../runners/runner.js';
import type { DriverLock, TaskStore } from '../../tasks/task-store.js';
import type { StageResult } from '../engine-contracts.js';
import type { StartMode } from './detached-driver-starter.js';
import type { TaskRecord } from './driver-task-record.js';
import type { StageSession } from './stage/stage-session.js';

import { publishesBranch, waitsAtStage } from '../../config/schema.js';
import { waitsForSlot } from '../../queue/slot-wait.js';
import { StageHolds } from '../../queue/stage-holds.js';
import { tasksById, waitsFor } from '../../queue/task-queue.js';
import { readBriefChat } from '../../tasks/brief-chat.js';
import { runAgentLabel } from '../../tasks/run-agent.js';
import { type StackStep, stackStep } from '../../tasks/task-stack.js';
import { type InboxEvent, RESTING_STATUSES, type TaskState } from '../../tasks/task-state.js';
import { errorMessage } from '../errors.js';
import { joinTexts } from '../join-texts.js';
import { settleDependencyWait } from '../tasks/queue/dependency-wait.js';
import { applyInboxEvent, applyStageResult } from '../transitions/transitions.js';
import { findStage } from '../workflow/stage-lookup.js';
import { configForTask } from '../workflow/task-workflow.js';
import { BaseRefresher } from './branches/driver-base-refresher.js';
import { type StackRefresh, StackRefresher } from './branches/driver-stack-refresher.js';
import { hasPublishedBranch } from './branches/published-branch.js';
import { DependentTaskRecord } from './driver-dependent-task-record.js';
import { HeldLock } from './driver-held-lock.js';
import { InboxReader, type UnreadEvent } from './driver-inbox-reader.js';
import { waitWithoutTimeout } from './driver-wait.js';
import { limitText, taskLimitHit } from './limits/run-limits.js';
import { PersonaRuns } from './personas/driver-persona-runs.js';
import { RunChannelFan } from './personas/driver-run-channel-fan.js';
import { InboxRunChannel, type StageRunChannel } from './personas/driver-run-channel.js';
import { heldMessagesNote, RESUME_FAILURE_REASONS } from './personas/held-messages.js';
import { StageExecutor } from './stage/driver-stage-executor.js';

export interface DriverDeps {
  paths: FactoryPaths;
  config: FactoryConfig;
  store: TaskStore;
  git: GitService;
  shell: ShellRunner;
  runners: Record<RunnerKind, AgentRunner>;
  launcher: ProcessLauncher;
  /** Fills ${FAC_PR_NUMBER} in stage gate notes, and finds the open PR of a task that says it needs no change. */
  pullRequests: Pick<PullRequestService, 'find' | 'numberFor'>;
  env: RuntimeEnv;
  /** Paces every wait for a driver or a brief update. */
  timers: TimerScheduler;
  /** argv prefix that runs this fac; commands see it as FAC_CLI. */
  cliArgv: readonly string[];
  /** Called after a publishesBranch stage passed and the new state is saved. Must not throw. */
  onBranchPublished?: () => void;
}

/** An unread inbox event, or one deferred from a run, whose line the cursor has already passed. */
interface NextEvent {
  event: InboxEvent;
  cursor?: number;
}

interface RunLeftovers {
  stage: string;
  leftovers: InboxEvent[];
  deferred: InboxEvent[];
  deliveryFailure?: string;
}

/** How one persona took a chat. */
type ChatOutcome =
  | { kind: 'delivered' }
  | { kind: 'failed'; persona: string; reason: string }
  | { kind: 'notResumed'; failure: ResumeFailure };

type FailedChat = Extract<ChatOutcome, { kind: 'failed' }>;

/** The chats that failed, and the reason of each distinct resume failure. */
function chatFailures(outcomes: readonly ChatOutcome[]): { failed: FailedChat[]; reasons: string[] } {
  const failed = outcomes.flatMap(outcome => (outcome.kind === 'failed' ? [outcome] : []));
  const failures = new Set(outcomes.flatMap(outcome => (outcome.kind === 'notResumed' ? [outcome.failure] : [])));

  return { failed, reasons: [...failures].map(failure => RESUME_FAILURE_REASONS[failure]) };
}

export const INTERRUPTED_NOTE = 'driver interrupted';
export const INTERRUPTED_EXIT_CODE = 130;

/** Runs one task's stages until it rests. The only writer of state.yaml after a task is created, except for dependsOn. */
export class TaskDriver {
  private readonly baseRefresher: BaseRefresher;
  private halted = false;
  private held: HeldLock | undefined;
  private readonly inbox: InboxReader;
  private readonly personaRuns: PersonaRuns;
  private readonly stackRefresher: StackRefresher;
  private readonly stages: StageExecutor;
  /** Set when the branch below is gone from origin; the task rests as awaiting_tasks until its dependency is done. */
  private waitingForBranchBelow = false;

  constructor(private readonly deps: DriverDeps) {
    this.inbox = new InboxReader(deps.store);
    this.baseRefresher = new BaseRefresher(deps);
    this.stackRefresher = new StackRefresher(deps);
    this.personaRuns = new PersonaRuns(deps);
    this.stages = new StageExecutor({ ...deps, personaRuns: this.personaRuns });
  }

  /** A driver that runs the task under its workflow (see configForTask). */
  static forTask(deps: DriverDeps, task: Pick<TaskState, 'kind'>): TaskDriver {
    return new TaskDriver({ ...deps, config: configForTask(deps.config, task) });
  }

  async drive(taskId: string, mode: StartMode = 'at-once'): Promise<TaskState> {
    let next = mode;

    for (;;) {
      const lock = await this.lockOnceBriefIsIdle(taskId, next);
      if (lock === undefined) {
        return this.deps.store.load(taskId);
      }

      const rested = await this.runLocked(new HeldLock(taskId, lock));
      const unread = this.unreadEvents(rested);
      if (this.halted || unread.length === 0) {
        return rested;
      }
      // The start policy starts a task that waits for a slot again, but no task with other events.
      next = waitsForSlot(rested, unread) ? 'if-slot-free' : 'at-once';
    }
  }

  /**
   * Parks the task as paused and kills live children. Called from SIGTERM/SIGINT handlers. The task is parked first,
   * because the drive can end and release its lock while the last children die. When the park fails, the children still
   * die and the lock is still released; then this rejects with the park's error.
   */
  async interrupt(): Promise<void> {
    this.halted = true;
    const { held } = this;
    try {
      if (held !== undefined) {
        this.parkInterrupted(held.taskId);
      }
    } finally {
      await this.deps.launcher.killAll();
      held?.release();
    }
  }

  wasInterrupted(): boolean {
    return this.halted;
  }

  /** Resolves to true when only setup ran and the stage must still run as a revision. */
  private async advance(record: TaskRecord, input: { revising: boolean; deferred: InboxEvent[] }): Promise<boolean> {
    // An event read after the reply can clear the feedback, and then there is nothing to revise.
    const revising = input.revising && record.state.pendingFeedback !== undefined;
    const setup = this.deps.config.workflow.setup;
    const ending = record.state.noChanges !== undefined;
    record.update(task => ({ ...task, status: 'running' }));
    const refresh: StackRefresh = ending ? { kind: 'kept' } : this.refreshBranch(record);
    if (refresh.kind === 'blocked') {
      this.applyResult(record, { kind: 'blocked', reason: refresh.reason, failureContext: refresh.reason });

      return false;
    }
    if (refresh.kind === 'waiting') {
      record.update(task => ({ ...task, status: 'awaiting_tasks' }));
      this.waitingForBranchBelow = true;

      return false;
    }

    if (!ending && !record.state.setupDone && setup !== undefined) {
      await this.runStep(record, {
        deferred: input.deferred,
        execute: channel => this.stages.setup(setup, { record, channel }),
        onPass: () => record.update(task => ({ ...task, setupDone: true, status: 'ready' })),
      });

      return revising;
    }

    const stage = findStage(this.deps.config.workflow, record.state.stage);
    if (stage === undefined) {
      this.applyResult(record, { kind: 'error', reason: `Stage "${record.state.stage}" is not in the workflow` });

      return false;
    }

    const result = await this.runStep(record, {
      deferred: input.deferred,
      execute: channel => this.stages.execute(stage, { record, channel, revising }),
    });

    if (result.kind === 'pass' && publishesBranch(stage) && !this.halted) {
      this.deps.onBranchPublished?.();
    }

    return false;
  }

  /** Applies one event; an inbox event also moves the cursor past its line in the same save. */
  private applyEvent(
    record: TaskRecord,
    event: InboxEvent,
    cursor?: number
  ): ReturnType<typeof applyInboxEvent>['effect'] {
    const { workflow } = this.deps.config;
    const applied = applyInboxEvent({ task: record.state, workflow, event, now: record.nowIso() });
    const next = cursor === undefined ? applied.task : { ...applied.task, inboxCursor: cursor };
    if (next !== record.state) {
      record.replace(next);
    }

    return applied.effect;
  }

  private applyResult(record: TaskRecord, result: StageResult): void {
    const { workflow } = this.deps.config;
    record.replace(applyStageResult({ task: record.state, workflow, result, now: record.nowIso() }));
  }

  /** Sends the text to every session of the current stage's latest round at once; holds it once the task limit is reached. */
  private async chat(record: TaskRecord, input: { text: string; deferred: InboxEvent[] }): Promise<void> {
    const { stage } = record.state;
    const { text } = input;
    const sessions = this.personaRuns.sessions(record, stage);
    if (sessions.length === 0) {
      this.holdForNextRun(record, { texts: [text], note: heldMessagesNote({ stage }) });

      return;
    }

    const spent = taskLimitHit(record.state, this.deps.config.workflow);
    if (spent !== undefined) {
      const note = heldMessagesNote({ stage, deliveryFailure: limitText(spent) });
      this.holdForNextRun(record, { texts: [text], note });
      this.recordHeldFailure(record, limitText(spent));

      return;
    }

    const source = new InboxRunChannel(this.deps.store, record);

    const outcomes = await RunChannelFan.runAll(source, sessions, (session, channel) =>
      this.chatWith(record, session, { text, channel })
    );

    const { failed, reasons } = chatFailures(outcomes);

    for (const { persona, reason } of failed) {
      record.update(task => ({ ...task, note: withNote(task.note, `chat failed for ${persona}: ${reason}`) }));
    }
    const heldFailures = [...failed.map(({ persona, reason }) => `${persona}: ${reason}`), ...reasons];

    if (heldFailures.length > 0) {
      this.recordHeldFailure(record, heldFailures.join('; '));
    }
    const leftovers = source.leftoversWithControl();
    if (reasons.length === 0 && source.haltRequested === undefined) {
      input.deferred.push(...leftovers);

      return;
    }

    this.holdMessages(record, {
      stage,
      leftovers,
      deferred: input.deferred,
      ...(reasons.length > 0 ? { firstMessage: text, deliveryFailure: reasons.join('; ') } : {}),
    });
  }

  private async chatWith(
    record: TaskRecord,
    { persona: name, scope, sessionId, round }: StageSession,
    input: { text: string; channel: StageRunChannel }
  ): Promise<ChatOutcome> {
    const agent = runAgentLabel({ persona: name, scope }) ?? name;
    try {
      const persona = this.personaRuns.persona(name);
      const { stage } = record.state;
      const chat = { ...input, record, stage, persona, scope, round, sessionId };
      const { outcome, limit } = await this.personaRuns.chat(chat);
      if (outcome.resumeFailure !== undefined) {
        return { kind: 'notResumed', failure: outcome.resumeFailure };
      }

      return limit === undefined ? { kind: 'delivered' } : { kind: 'failed', persona: agent, reason: limitText(limit) };
    } catch (error) {
      return { kind: 'failed', persona: agent, reason: (error as Error).message };
    }
  }

  /**
   * Applies queued and new inbox events one at a time. The cursor passes an event only once it is applied, and the
   * inbox is re-read after each one because a chat's channel may consume the lines that follow it. Messages up to
   * handledCursor only move the cursor: the brief agent has acted on them.
   * Returns true when any event asked for a revision; its text is in pendingFeedback.
   */
  private async drainInbox(
    record: TaskRecord,
    { deferred, handledCursor }: { deferred: InboxEvent[]; handledCursor: number }
  ): Promise<boolean> {
    let revising = false;
    while (!this.halted) {
      const next = this.takeEvent(record, deferred);
      if (next === undefined) {
        break;
      }
      if (isHandledMessage(next, handledCursor)) {
        record.update(task => ({ ...task, inboxCursor: next.cursor }));
        continue;
      }

      const effect = this.applyEvent(record, next.event, next.cursor);
      if (effect.kind === 'revise') {
        revising = true;
      }
      if (effect.kind === 'chat') {
        await this.chat(record, { text: effect.text, deferred });
      }
    }

    return revising;
  }

  /**
   * At a gate, or in a brainstorm at the stage that ran, leftover messages go to that stage's sessions as chats.
   * Elsewhere they cannot: the session that ran has already had its chance (persona stages deliver late messages before
   * returning) and the task may have moved to a stage with no session, so they wait as feedback for the next persona
   * run. The note names the failure when a failed late delivery returned them.
   */
  private handOver(record: TaskRecord, input: RunLeftovers): void {
    const { status, stage } = record.state;
    if (status === 'awaiting_gate' || (status === 'brainstorming' && stage === input.stage)) {
      input.deferred.push(...input.leftovers);

      return;
    }
    this.holdMessages(record, input);
  }

  private holdForNextRun(record: TaskRecord, input: { texts: readonly string[]; note: string }): void {
    record.update(task => ({
      ...task,
      pendingFeedback: joinTexts([task.pendingFeedback, ...input.texts]),
      note: withNote(task.note, input.note),
    }));
  }

  private holdMessages(record: TaskRecord, input: RunLeftovers & { firstMessage?: string }): void {
    const texts = input.firstMessage === undefined ? [] : [input.firstMessage];

    for (const event of input.leftovers) {
      if (event.type === 'message') {
        texts.push(event.text);
      } else {
        input.deferred.push(event);
      }
    }
    if (texts.length === 0) {
      return;
    }

    this.holdForNextRun(record, {
      texts,
      note: heldMessagesNote({ stage: input.stage, deliveryFailure: input.deliveryFailure }),
    });
  }

  /**
   * The driver lock, taken once no update of the task's brief runs; undefined when another driver holds it or this one
   * is interrupted, or when no slot is free in if-slot-free mode. The driver lock is written before the brief lock is read, and an update does the reverse, so a
   * stage and an update never run together. A waiting driver holds no lock, so queue writes still work.
   */
  private async lockOnceBriefIsIdle(taskId: string, mode: StartMode): Promise<DriverLock | undefined> {
    const { store, config } = this.deps;

    const acquire = (): DriverLock | undefined =>
      mode === 'at-once' ? store.acquireLock(taskId) : store.acquireLockInFreeSlot(taskId, config.workflow.maxParallel);

    while (!this.halted) {
      if (!store.isBriefUpdateRunning(taskId)) {
        const lock = acquire();
        if (lock === undefined || !store.isBriefUpdateRunning(taskId)) {
          return lock;
        }
        lock.release();
      }
      await waitWithoutTimeout(this.deps, () => this.halted || !store.isBriefUpdateRunning(taskId));
    }

    return undefined;
  }

  private openRecord(taskId: string): DependentTaskRecord {
    const { store, paths, env } = this.deps;
    const record = new DependentTaskRecord({ store, paths, env, halted: () => this.halted }, store.load(taskId));
    if (record.state.status === 'running') {
      record.update(task => ({ ...task, status: 'ready' }));
    }

    return record;
  }

  private parkInterrupted(taskId: string): void {
    const { store, env } = this.deps;
    const task = store.load(taskId);
    if (task.status === 'ready' || task.status === 'running') {
      const pendingFeedback = joinTexts([task.pendingFeedback, ...this.personaRuns.undeliveredMessages]);

      store.save({
        ...task,
        pendingFeedback,
        status: 'paused',
        note: INTERRUPTED_NOTE,
        updatedAt: env.now().toISOString(),
      });
    }
  }

  private recordHeldFailure(record: TaskRecord, failure: string): void {
    record.update(task => {
      const held = task.brainstorm?.held;
      if (task.status !== 'brainstorming' || held === undefined) {
        return task;
      }

      return { ...task, brainstorm: { ...task.brainstorm, held: { ...held, deliveryFailure: failure } } };
    });
  }

  /** A moved branch may have new dependencies, so setup runs again. */
  private refreshBase(record: TaskRecord): void {
    const baseRef = this.baseRefresher.refresh(record.state);
    if (baseRef !== undefined) {
      record.update(task => ({ ...task, baseRef, setupDone: false }));
    }
  }

  /** Puts the branch where it belongs before the next stage. */
  private refreshBranch(record: TaskRecord): StackRefresh {
    const step = this.stackStepOf(record.state);
    if (step.kind === 'none') {
      this.refreshBase(record);

      return { kind: 'kept' };
    }

    const refresh = this.stackRefresher.refresh(record.state, step);
    if (refresh.kind === 'updated') {
      const { baseRef, stack, moved } = refresh;

      const leftStack = stack === undefined;
      const landedNow = stack?.landed === true && record.state.stack?.landed !== true;
      const branchMoved = moved || leftStack || landedNow;

      record.update(({ stack: _previous, ...task }) => ({
        ...task,
        baseRef,
        ...(stack === undefined ? {} : { stack }),
        ...(moved ? { setupDone: false } : {}),
        ...(branchMoved ? { branchMoved: true as const } : {}),
      }));
    }

    return refresh;
  }

  private async runLocked(held: HeldLock): Promise<TaskState> {
    this.held = held;
    try {
      return await this.runUntilRest(held.taskId);
    } finally {
      this.held = undefined;
      held.release();
    }
  }

  private async runStep(
    record: TaskRecord,
    step: {
      deferred: InboxEvent[];
      execute: (channel: InboxRunChannel) => Promise<StageResult>;
      onPass?: () => void;
    }
  ): Promise<StageResult> {
    const stage = record.state.stage;
    const channel = new InboxRunChannel(this.deps.store, record);
    const result = await step.execute(channel);
    const leftovers = channel.leftovers();
    const halt = channel.haltRequested;

    if (halt !== undefined) {
      this.applyEvent(record, halt);
    } else if (result.kind === 'pass' && step.onPass !== undefined) {
      step.onPass();
    } else {
      this.applyResult(record, result);
    }
    this.handOver(record, { stage, leftovers, deferred: step.deferred, deliveryFailure: channel.deliveryFailure });
    this.personaRuns.clearDeliveries();

    return result;
  }

  private async runUntilRest(taskId: string): Promise<TaskState> {
    const record = this.openRecord(taskId);
    const { handledCursor } = readBriefChat(this.deps.store, taskId);
    const deferred: InboxEvent[] = [];
    let revising = false;

    for (;;) {
      revising = (await this.drainInbox(record, { deferred, handledCursor })) || revising;
      if (!this.halted) {
        this.settleDependencies(record);
      }
      if (this.halted || RESTING_STATUSES.has(record.state.status)) {
        return record.state;
      }
      revising = await this.advance(record, { revising, deferred });
      if (this.waitingForBranchBelow) {
        return record.state;
      }
    }
  }

  /** Holds the task before a stage that waits for dependencies or conflicts, or lets a waiting task go on. */
  private settleDependencies(record: DependentTaskRecord): void {
    const { config, store, env } = this.deps;
    const { workflow } = config;
    const stage = findStage(workflow, record.state.stage);
    const waits = stage !== undefined && waitsAtStage(stage);
    if (!waits && record.state.status !== 'awaiting_tasks') {
      return;
    }

    record.settleWait((task, tasks) => {
      const holds = StageHolds.forStore({
        tasks,
        store,
        workflowOf: other => configForTask(config, other).workflow,
        env,
      });

      return settleDependencyWait({
        task,
        workflow,
        openDependencies: waitsFor(task, tasksById(tasks)),
        hold: holds.holdOf(task),
        overdueConflict: holds.overdueConflictOf(task),
        now: record.nowIso(),
      });
    });
  }

  private stackStepOf(task: TaskState): StackStep {
    if (task.parent === undefined && task.stack === undefined) {
      return { kind: 'none' };
    }
    const { config, store } = this.deps;

    return stackStep({
      task,
      tasks: store.list(),
      isPublished: other => hasPublishedBranch(config.workflow, other),
    });
  }

  private takeEvent(record: TaskRecord, deferred: InboxEvent[]): NextEvent | undefined {
    const queued = deferred.shift();
    if (queued !== undefined) {
      return { event: queued };
    }

    const unread = this.inbox.next(record.taskId, record.state.inboxCursor);
    if (unread.event !== undefined) {
      return unread;
    }
    if (unread.cursor !== record.state.inboxCursor) {
      record.update(task => ({ ...task, inboxCursor: unread.cursor }));
    }

    return undefined;
  }

  private unreadEvents(task: TaskState): InboxEvent[] {
    return this.deps.store.readInbox(task.id, task.inboxCursor).events;
  }
}

function isHandledMessage(next: NextEvent, handledCursor: number): next is UnreadEvent {
  return next.event.type === 'message' && next.cursor !== undefined && next.cursor <= handledCursor;
}

function withNote(note: string | undefined, line: string): string {
  return note === undefined ? line : `${note}\n${line}`;
}

export interface SignalHandlerOptions {
  exit: (code: number) => void;
  /** Receives one line without a newline when the interrupt fails; defaults to stderr. */
  report: (line: string) => void;
  signals: readonly NodeJS.Signals[];
}

/** Interrupt on SIGTERM/SIGINT: kill children, mark the task paused, release the lock, exit 130. */
export function installDriverSignalHandlers(
  driver: Pick<TaskDriver, 'interrupt'>,
  options: Partial<SignalHandlerOptions> = {}
): () => void {
  const exit = options.exit ?? ((code: number) => process.exit(code));

  const report =
    options.report ??
    ((line: string) => {
      process.stderr.write(`${line}\n`);
    });

  const signals = options.signals ?? (['SIGTERM', 'SIGINT'] as const);

  const handler = (): void => {
    void driver
      .interrupt()
      .catch((error: unknown) => {
        report(`interrupt failed: ${errorMessage(error)}`);
      })
      .finally(() => {
        exit(INTERRUPTED_EXIT_CODE);
      });
  };

  for (const signal of signals) {
    process.once(signal, handler);
  }

  return () => {
    for (const signal of signals) {
      process.off(signal, handler);
    }
  };
}
