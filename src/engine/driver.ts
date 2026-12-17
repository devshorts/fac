import type { FactoryConfig, RunnerKind } from '../config/schema.js';
import type { RuntimeEnv } from '../env/runtime-env.js';
import type { TimerScheduler } from '../env/timer-scheduler.js';
import type { GitService } from '../git/git-service.js';
import type { PullRequestService } from '../github/pull-request-service.js';
import type { FactoryPaths } from '../paths/factory-paths.js';
import type { ProcessLauncher, ShellRunner } from '../process/process-launcher.js';
import type { AgentRunner } from '../runners/runner.js';
import type { DriverLock, TaskStore } from '../tasks/task-store.js';
import type { StageResult } from './engine-contracts.js';
import type { StageSession } from './stage-session.js';

import { publishesBranch, waitsAtStage } from '../config/schema.js';
import { StageHolds } from '../queue/stage-holds.js';
import { tasksById, waitsFor } from '../queue/task-queue.js';
import { readBriefChat } from '../tasks/brief-chat.js';
import { type StackStep, stackStep } from '../tasks/task-stack.js';
import { type InboxEvent, RESTING_STATUSES, type TaskState } from '../tasks/task-state.js';
import { settleDependencyWait } from './dependency-wait.js';
import { BaseRefresher } from './driver-base-refresher.js';
import { HeldLock } from './driver-held-lock.js';
import { InboxReader, type UnreadEvent } from './driver-inbox-reader.js';
import { PersonaRuns } from './driver-persona-runs.js';
import { InboxRunChannel, RunChannelFan, type StageRunChannel } from './driver-run-channel.js';
import { type StackRefresh, StackRefresher } from './driver-stack-refresher.js';
import { StageExecutor } from './driver-stage-executor.js';
import { TaskRecord } from './driver-task-record.js';
import { waitWithoutTimeout } from './driver-wait.js';
import { hasPublishedBranch } from './published-branch.js';
import { findStage } from './stage-lookup.js';
import { configForTask } from './task-workflow.js';
import { applyInboxEvent, applyStageResult } from './transitions.js';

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

/** How one persona took a chat. */
type ChatOutcome =
  { kind: 'delivered' } | { kind: 'failed'; persona: string; reason: string } | { kind: 'sessionMissing' };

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

  async drive(taskId: string): Promise<TaskState> {
    for (;;) {
      const lock = await this.lockOnceBriefIsIdle(taskId);
      if (lock === undefined) {
        return this.deps.store.load(taskId);
      }

      const rested = await this.runLocked(new HeldLock(taskId, lock));
      if (this.halted || !this.hasUnreadEvents(rested)) {
        return rested;
      }
    }
  }

  /**
   * Parks the task as paused and kills live children. Called from SIGTERM/SIGINT handlers. The task is parked first,
   * because the drive can end and release its lock while the last children die.
   */
  async interrupt(): Promise<void> {
    this.halted = true;
    const { held } = this;
    if (held !== undefined) {
      this.parkInterrupted(held.taskId);
    }
    await this.deps.launcher.killAll();
    held?.release();
  }

  wasInterrupted(): boolean {
    return this.halted;
  }

  /** Resolves to the revision still to deliver when only setup ran, else undefined. */
  private async advance(
    record: TaskRecord,
    input: { revision?: string; deferred: InboxEvent[] }
  ): Promise<string | undefined> {
    const setup = this.deps.config.workflow.setup;
    const ending = record.state.noChanges !== undefined;
    record.update(task => ({ ...task, status: 'running' }));
    const refresh: StackRefresh = ending ? { kind: 'kept' } : this.refreshBranch(record);
    if (refresh.kind === 'blocked') {
      this.applyResult(record, { kind: 'blocked', reason: refresh.reason, failureContext: refresh.reason });

      return undefined;
    }
    if (refresh.kind === 'waiting') {
      record.update(task => ({ ...task, status: 'awaiting_tasks' }));
      this.waitingForBranchBelow = true;

      return undefined;
    }

    if (!ending && !record.state.setupDone && setup !== undefined) {
      await this.runStep(record, {
        deferred: input.deferred,
        execute: channel => this.stages.setup(setup, { record, channel }),
        onPass: () => record.update(task => ({ ...task, setupDone: true, status: 'ready' })),
      });

      // pendingFeedback holds the revision plus any message sent during setup.
      return input.revision === undefined ? undefined : record.state.pendingFeedback;
    }

    const stage = findStage(this.deps.config.workflow, record.state.stage);
    if (stage === undefined) {
      this.applyResult(record, { kind: 'error', reason: `Stage "${record.state.stage}" is not in the workflow` });

      return undefined;
    }

    // pendingFeedback holds the revision plus any message held since the reply.
    const revision = input.revision === undefined ? undefined : record.state.pendingFeedback;

    const result = await this.runStep(record, {
      deferred: input.deferred,
      execute: channel => this.stages.execute(stage, { record, channel, revision }),
    });

    if (result.kind === 'pass' && publishesBranch(stage) && !this.halted) {
      this.deps.onBranchPublished?.();
    }

    return undefined;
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

  /** Sends the text to every session of the current stage's latest round at once. */
  private async chat(record: TaskRecord, input: { text: string; deferred: InboxEvent[] }): Promise<void> {
    const { stage } = record.state;
    const { text } = input;
    const sessions = this.personaRuns.sessions(record, stage);
    if (sessions.length === 0) {
      this.holdForNextRun(record, { texts: [text], note: heldMessagesNote({ stage }) });

      return;
    }

    const source = new InboxRunChannel(this.deps.store, record);

    const outcomes = await RunChannelFan.runAll(source, sessions, (session, channel) =>
      this.chatWith(record, session, { text, channel })
    );

    for (const { persona, reason } of outcomes.filter(outcome => outcome.kind === 'failed')) {
      record.update(task => ({ ...task, note: withNote(task.note, `chat failed for ${persona}: ${reason}`) }));
    }
    if (outcomes.some(outcome => outcome.kind === 'sessionMissing')) {
      this.holdForNextRun(record, { texts: [text, ...source.takeMessages()], note: missingSessionNote(stage) });
    }
    input.deferred.push(...source.leftoversWithControl());
  }

  private async chatWith(
    record: TaskRecord,
    { persona: name, sessionId, round }: StageSession,
    input: { text: string; channel: StageRunChannel }
  ): Promise<ChatOutcome> {
    try {
      const persona = this.personaRuns.persona(name);
      const { stage } = record.state;
      const { outcome } = await this.personaRuns.chat({ ...input, record, stage, persona, round, sessionId });

      return { kind: outcome.sessionMissing === true ? 'sessionMissing' : 'delivered' };
    } catch (error) {
      return { kind: 'failed', persona: name, reason: (error as Error).message };
    }
  }

  /**
   * Applies queued and new inbox events one at a time. The cursor passes an event only once it is applied, and the
   * inbox is re-read after each one because a chat's channel may consume the lines that follow it. Messages up to
   * handledCursor only move the cursor: the brief agent has acted on them.
   * Returns the revise text, if any event asked for one.
   */
  private async drainInbox(
    record: TaskRecord,
    { deferred, handledCursor }: { deferred: InboxEvent[]; handledCursor: number }
  ): Promise<string | undefined> {
    let revision: string | undefined;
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
        revision = joinTexts([revision, effect.text]);
      }
      if (effect.kind === 'chat') {
        await this.chat(record, { text: effect.text, deferred });
      }
    }

    return revision;
  }

  /**
   * Leftover messages cannot become chats: the session that ran has already had its chance (persona stages deliver
   * late messages before returning) and the task may have moved to a stage with no session. At a gate they are
   * replies; otherwise they wait as feedback for the next persona run. Messages a failed late delivery returned are
   * handled the same way, and the note names the failure.
   */
  private handOver(
    record: TaskRecord,
    input: { stage: string; leftovers: InboxEvent[]; deferred: InboxEvent[]; deliveryFailure?: string }
  ): void {
    if (record.state.status === 'awaiting_gate') {
      input.deferred.push(...input.leftovers);

      return;
    }
    const texts: string[] = [];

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

  private hasUnreadEvents(task: TaskState): boolean {
    return this.deps.store.readInbox(task.id, task.inboxCursor).events.length > 0;
  }

  private holdForNextRun(record: TaskRecord, input: { texts: readonly string[]; note: string }): void {
    record.update(task => ({
      ...task,
      pendingFeedback: joinTexts([task.pendingFeedback, ...input.texts]),
      note: withNote(task.note, input.note),
    }));
  }

  /**
   * The driver lock, taken once no update of the task's brief runs; undefined when another driver holds it or this one
   * is interrupted. The driver lock is written before the brief lock is read, and an update does the reverse, so a
   * stage and an update never run together. A waiting driver holds no lock, so queue writes still work.
   */
  private async lockOnceBriefIsIdle(taskId: string): Promise<DriverLock | undefined> {
    const { store } = this.deps;

    while (!this.halted) {
      if (!store.isBriefUpdateRunning(taskId)) {
        const lock = store.acquireLock(taskId);
        if (lock === undefined || !store.isBriefUpdateRunning(taskId)) {
          return lock;
        }
        lock.release();
      }
      await waitWithoutTimeout(this.deps, () => this.halted || !store.isBriefUpdateRunning(taskId));
    }

    return undefined;
  }

  private openRecord(taskId: string): TaskRecord {
    const { store, paths, env } = this.deps;
    const record = new TaskRecord({ store, paths, env, halted: () => this.halted }, store.load(taskId));
    if (record.state.status === 'running') {
      record.update(task => ({ ...task, status: 'ready' }));
    }

    return record;
  }

  private parkInterrupted(taskId: string): void {
    const { store, env } = this.deps;
    const task = store.load(taskId);
    if (task.status === 'ready' || task.status === 'running') {
      store.save({ ...task, status: 'paused', note: INTERRUPTED_NOTE, updatedAt: env.now().toISOString() });
    }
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

      record.update(({ stack: _previous, ...task }) => ({
        ...task,
        baseRef,
        ...(stack === undefined ? {} : { stack }),
        ...(moved ? { setupDone: false } : {}),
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

    if (halt !== undefined && result.kind !== 'stopped') {
      this.applyEvent(record, { type: halt, at: record.nowIso() });
    } else if (result.kind === 'pass' && step.onPass !== undefined) {
      step.onPass();
    } else {
      this.applyResult(record, result);
    }
    this.handOver(record, { stage, leftovers, deferred: step.deferred, deliveryFailure: channel.deliveryFailure });

    return result;
  }

  private async runUntilRest(taskId: string): Promise<TaskState> {
    const record = this.openRecord(taskId);
    const { handledCursor } = readBriefChat(this.deps.store, taskId);
    const deferred: InboxEvent[] = [];
    let revision: string | undefined;

    for (;;) {
      revision = joinTexts([revision, await this.drainInbox(record, { deferred, handledCursor })]);
      if (!this.halted) {
        this.settleDependencies(record);
      }
      if (this.halted || RESTING_STATUSES.has(record.state.status)) {
        return record.state;
      }
      revision = await this.advance(record, { revision, deferred });
      if (this.waitingForBranchBelow) {
        return record.state;
      }
    }
  }

  /** Holds the task before a stage that waits for dependencies or conflicts, or lets a waiting task go on. */
  private settleDependencies(record: TaskRecord): void {
    const { config, store, env } = this.deps;
    const { workflow } = config;
    const stage = findStage(workflow, record.state.stage);
    const waits = stage !== undefined && waitsAtStage(stage);
    if (!waits && record.state.status !== 'awaiting_tasks') {
      return;
    }

    record.settleWait(store, (task, tasks) => {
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
}

function isHandledMessage(next: NextEvent, handledCursor: number): next is UnreadEvent {
  return next.event.type === 'message' && next.cursor !== undefined && next.cursor <= handledCursor;
}

export function heldMessagesNote(input: { stage: string; deliveryFailure?: string }): string {
  const held = `Messages sent during "${input.stage}" are held for the next agent run`;

  return input.deliveryFailure === undefined ? held : `${held}; delivery failed: ${input.deliveryFailure}`;
}

export function missingSessionNote(stage: string): string {
  return `Messages sent during "${stage}" are held for the next agent run because the saved session no longer exists`;
}

/** The present texts as paragraphs; undefined when there are none. */
function joinTexts(texts: readonly (string | undefined)[]): string | undefined {
  const present = texts.filter(text => text !== undefined);

  return present.length === 0 ? undefined : present.join('\n\n');
}

function withNote(note: string | undefined, line: string): string {
  return note === undefined ? line : `${note}\n${line}`;
}

export interface SignalHandlerOptions {
  exit: (code: number) => void;
  signals: readonly NodeJS.Signals[];
}

/** Interrupt on SIGTERM/SIGINT: kill children, mark the task paused, release the lock, exit 130. */
export function installDriverSignalHandlers(
  driver: Pick<TaskDriver, 'interrupt'>,
  options: Partial<SignalHandlerOptions> = {}
): () => void {
  const exit = options.exit ?? ((code: number) => process.exit(code));
  const signals = options.signals ?? (['SIGTERM', 'SIGINT'] as const);

  const handler = (): void => {
    void driver.interrupt().finally(() => {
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
