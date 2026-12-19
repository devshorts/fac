import type { RunnerKind } from '../config/schema.js';
import type { RuntimeEnv } from '../env/runtime-env.js';
import type { GroupProcess, ProcessLauncher } from '../process/process-launcher.js';
import type { AgentRunner, ChatLogParser, ResumeFailure, RunOutcome, RunRequest, ToolCallParser } from './runner.js';

import { type ScheduledTimer, systemTimerScheduler, type TimerScheduler } from '../env/timer-scheduler.js';
import { ClaudeChatParser } from './chat-parsers.js';
import {
  buildClaudeArgs,
  type ClaudeLine,
  claudeRunEnv,
  type ClaudeSession,
  claudeUserLine,
  COMMAND_WAIT,
  parseClaudeLine,
  RESUME_TARGET_NOT_FOUND,
} from './claude-protocol.js';
import { readLines } from './line-reader.js';
import { formatClaudeLogLine } from './log-format.js';
import { RunLog } from './run-log.js';
import { DEFAULT_POLL_MS } from './run-timing.js';
import { ClaudeToolCalls } from './tool-call-parsers.js';
import { UsageMeter } from './usage-meter.js';

const COMMAND_WAIT_MINUTES = 30;

export const DEFAULT_EXIT_GRACE_MS = 60_000;

export interface ClaudeRunnerOptions {
  launcher: ProcessLauncher;
  env: RuntimeEnv;
  claudePath?: string;
  /** Merged over the launcher's environment for every run. */
  processEnv?: Record<string, string>;
  /** ms of inactivity after a result when no command wait is active. Default DEFAULT_EXIT_GRACE_MS. */
  exitGraceMs?: number;
  scheduler?: TimerScheduler;
}

export function exitGraceNote(graceMs: number, lastResultIsError: boolean): string {
  const lastResult = lastResultIsError ? 'its last result, which was an error' : 'its last result';

  return `claude did not exit after ${lastResult}; fac ended it after ${Math.round(graceMs / 1000)}s`;
}

function missingAnswerNote(graceMs: number): string {
  return `Claude replied ${COMMAND_WAIT} without a final answer. fac ended the run after ${Math.round(graceMs / 1000)}s of inactivity.`;
}

interface ClaudeRunInput {
  request: RunRequest;
  child: GroupProcess;
  env: RuntimeEnv;
  session: ClaudeSession;
  exitGraceMs: number;
  scheduler: TimerScheduler;
}

type ExitDeadline = {
  kind: 'commands' | 'grace' | 'missing-answer';
  delayMs: number;
  note: string;
  exitCode: 0 | 1;
};

type ClaudeResultLine = Extract<ClaudeLine, { kind: 'result' }>;

/**
 * Keep stdin open during command waits so Claude can receive steering messages.
 * Claude may keep sending keep_alive lines after its final result.
 */
class ClaudeRun {
  /** True until claude shows that the session to resume exists, with its init line or a result. */
  private awaitingResume: boolean;
  private backgroundCommands = false;
  private budgetReached = false;
  private readonly child: GroupProcess;
  private commandWait: 'waiting' | 'resumed' | undefined;
  private exited = false;
  private readonly exitGraceMs: number;
  private exitWait: { kind: ExitDeadline['kind']; timer: ScheduledTimer } | undefined;
  private groupKilled: Promise<void> | undefined;
  private lastResultIsError = false;
  private readonly log: RunLog;
  private pauseRequested = false;
  private readonly request: RunRequest;
  private resetMs: number | undefined;
  private resumeFailure: ResumeFailure | undefined;
  private readonly scheduler: TimerScheduler;
  private readonly seenResults = new Set<string>();
  private sessionId: string;
  private stdinOpen = true;
  private stopped = false;
  private termination: { note: string; exitCode: number } | undefined;
  private readonly turnTexts: string[] = [];
  private readonly usage = new UsageMeter();

  constructor(input: ClaudeRunInput) {
    this.request = input.request;
    this.child = input.child;
    this.sessionId = input.session.id;
    this.awaitingResume = input.session.kind === 'resume';
    this.exitGraceMs = input.exitGraceMs;
    this.scheduler = input.scheduler;
    this.log = new RunLog(input.request.logPath, input.env);
  }

  async execute(): Promise<RunOutcome> {
    this.child.stdin.on('error', () => {
      this.stdinOpen = false;
    });

    // Nothing reads stderr; drain it so a chatty child cannot block on a full pipe.
    this.child.stderr.resume();
    this.send([this.request.firstMessage]);

    const timer = setInterval(() => {
      this.poll();
    }, this.request.pollMs ?? DEFAULT_POLL_MS);

    const exited = this.child.exited.then(exitCode => {
      this.exited = true;
      this.exitWait?.timer.cancel();

      return exitCode;
    });

    try {
      const [exitCode] = await Promise.all([
        exited,
        readLines(this.child.stdout, line => {
          this.handleLine(line);
        }),
      ]);

      await this.groupKilled;
      const resumeFailure = this.failedResume();
      if (this.commandWait !== undefined && !this.stopped && this.termination === undefined) {
        this.recordTermination(
          'Claude exited while waiting for background commands without a final answer',
          exitCode || 1
        );
      }

      return {
        ...(this.lastResultIsError && this.resetMs !== undefined ? { retryAtMs: this.resetMs } : {}),
        sessionId: this.sessionId,
        exitCode: this.finalExitCode(exitCode),
        turnTexts: this.turnTexts,
        stopped: this.stopped,
        tokens: this.usage.tokens(),
        sessionCostUsd: this.usage.sessionCostUsd(),
        ...(resumeFailure === undefined ? {} : { resumeFailure }),
        ...(this.budgetReached ? { budgetReached: true } : {}),
        ...(this.termination === undefined ? {} : { note: this.termination.note }),
      };
    } finally {
      clearInterval(timer);
      this.exitWait?.timer.cancel();
    }
  }

  private afterResult(): void {
    this.readControl();
    if (this.stopped) {
      return;
    }
    if (this.pauseRequested) {
      this.endInput();

      return;
    }
    if (this.stdinOpen && !this.sendSteering() && this.commandWait === undefined) {
      this.closeStdin();
    }
  }

  private armExitGrace(): void {
    const deadline = this.exitDeadline();
    if (deadline?.kind === 'commands' && this.exitWait?.kind === 'commands') {
      return;
    }

    this.exitWait?.timer.cancel();
    if (deadline === undefined) {
      this.exitWait = undefined;

      return;
    }

    const timer = this.scheduler.schedule(deadline.delayMs, () => {
      this.endAfterGrace(deadline.note, deadline.exitCode);
    });

    this.exitWait = { kind: deadline.kind, timer };
  }

  private closeStdin(): void {
    this.stdinOpen = false;
    this.child.stdin.end();
  }

  /** Background agents can make claude repeat a result event; a repeat counts once. */
  private countResult(line: ClaudeResultLine): void {
    if (this.seenResults.has(line.dedupKey)) {
      return;
    }
    this.seenResults.add(line.dedupKey);
    if (this.awaitingResume && !line.budgetReached && (line.isError || line.startupFailureReason !== undefined)) {
      this.resumeFailure = line.startupFailureReason === RESUME_TARGET_NOT_FOUND ? 'session-missing' : 'not-started';
      this.lastResultIsError = true;
      this.endInput();

      return;
    }
    this.awaitingResume = false;
    this.lastResultIsError = line.isError;

    this.commandWait =
      !line.isError && !line.budgetReached && line.text.trim() === COMMAND_WAIT ? 'waiting' : undefined;

    this.turnTexts.push(line.text);
    this.usage.addTokens(line.tokens);
    this.usage.reportSessionCost(line.sessionCostUsd);
    if (line.budgetReached) {
      this.budgetReached = true;
      this.endInput();

      return;
    }
    this.afterResult();
  }

  private endAfterGrace(note: string, exitCode: number): void {
    if (this.exited || this.groupKilled !== undefined) {
      return;
    }
    this.recordTermination(note, exitCode);
    this.groupKilled = this.child.kill();
  }

  /** Ends the input without taking the channel's messages, so they stay for the next run. */
  private endInput(): void {
    if (this.stdinOpen) {
      this.closeStdin();
    }
  }

  private exitDeadline(): ExitDeadline | undefined {
    if (this.seenResults.size === 0 || this.groupKilled !== undefined || this.exited) {
      return undefined;
    }
    if (this.commandWait !== undefined && this.backgroundCommands) {
      return {
        kind: 'commands',
        delayMs: COMMAND_WAIT_MINUTES * 60_000,
        note: `Claude waited ${COMMAND_WAIT_MINUTES} minutes for background commands`,
        exitCode: 1,
      };
    }
    if (this.commandWait !== undefined) {
      return {
        kind: 'missing-answer',
        delayMs: this.exitGraceMs,
        note: missingAnswerNote(this.exitGraceMs),
        exitCode: 1,
      };
    }
    if (this.stdinOpen) {
      return undefined;
    }

    return {
      kind: 'grace',
      delayMs: this.exitGraceMs,
      note: exitGraceNote(this.exitGraceMs, this.lastResultIsError),
      exitCode: this.lastResultIsError ? 1 : 0,
    };
  }

  /** Why the session to resume never started, once the process has exited; undefined when it did or the session is new. */
  private failedResume(): ResumeFailure | undefined {
    return this.resumeFailure ?? (this.awaitingResume ? 'not-started' : undefined);
  }

  private finalExitCode(childExitCode: number): number {
    if (this.failedResume() !== undefined) {
      return childExitCode === 0 ? 1 : childExitCode;
    }

    return this.termination?.exitCode ?? childExitCode;
  }

  private handleLine(raw: string): void {
    this.log.append(raw);
    const line = parseClaudeLine(raw);
    if (line.kind === 'usage-window') {
      this.resetMs = line.resetMs;

      return;
    }
    if (line.kind === 'keep_alive') {
      return;
    }
    if (line.sessionId !== undefined && line.sessionId !== this.sessionId) {
      this.sessionId = line.sessionId;
      this.request.onSessionId(line.sessionId);
    }
    if (line.kind === 'background-commands') {
      this.backgroundCommands = line.running;
    }
    if (line.kind === 'turn-activity') {
      this.markResumed();
    }
    if (line.kind === 'init') {
      this.awaitingResume = false;
    }
    if (line.kind === 'result') {
      this.countResult(line);
    }
    this.armExitGrace();
  }

  private markResumed(): void {
    if (this.commandWait !== undefined) {
      this.commandWait = 'resumed';
    }
  }

  private poll(): void {
    this.readControl();
    if (this.stopped || !this.stdinOpen || this.pauseRequested || this.awaitingResume) {
      return;
    }
    if (this.sendSteering() && this.commandWait !== undefined) {
      this.armExitGrace();
    }
  }

  private readControl(): void {
    if (this.stopped) {
      return;
    }
    const control = this.request.channel.control();
    if (control === 'pause') {
      this.pauseRequested = true;
    }
    if (control === 'stop' || (this.pauseRequested && this.commandWait === 'waiting')) {
      this.stop();
    }
  }

  private recordTermination(note: string, exitCode: number): void {
    this.termination = { note, exitCode };
    this.log.appendNote(note);
  }

  private send(texts: readonly string[]): void {
    for (const text of texts) {
      const line = claudeUserLine(text);
      this.log.append(line);
      this.child.stdin.write(`${line}\n`);
    }
  }

  private sendSteering(): boolean {
    const messages = this.request.channel.takeMessages();
    if (messages.length === 0) {
      return false;
    }

    this.send(messages);
    this.markResumed();

    return true;
  }

  private stop(): void {
    this.stopped = true;
    // The leader can exit before the rest of its group; run() must not return until every member is gone.
    this.groupKilled = this.child.kill();
  }
}

export class ClaudeRunner implements AgentRunner {
  readonly kind: RunnerKind = 'claude';
  private readonly claudePath: string;
  private readonly env: RuntimeEnv;
  private readonly exitGraceMs: number;
  private readonly launcher: ProcessLauncher;
  private readonly processEnv: Record<string, string> | undefined;
  private readonly scheduler: TimerScheduler;

  constructor(options: ClaudeRunnerOptions) {
    this.launcher = options.launcher;
    this.env = options.env;
    this.processEnv = options.processEnv;
    this.claudePath = options.claudePath ?? 'claude';
    this.exitGraceMs = options.exitGraceMs ?? DEFAULT_EXIT_GRACE_MS;
    this.scheduler = options.scheduler ?? systemTimerScheduler;
  }

  chatParser(): ChatLogParser {
    return new ClaudeChatParser();
  }

  formatLogLine(raw: string): string | undefined {
    return formatClaudeLogLine(raw);
  }

  interactiveArgv(sessionId: string, sessionName: string): string[] {
    return [this.claudePath, '--resume', sessionId, '--name', sessionName];
  }

  async run(request: RunRequest): Promise<RunOutcome> {
    const session = this.sessionFor(request);
    request.onSessionId(session.id);

    const child = this.launcher.spawn(this.claudePath, buildClaudeArgs(request, session), {
      cwd: request.cwd,
      env: { ...claudeRunEnv(request), ...this.processEnv },
    });

    return new ClaudeRun({
      request,
      child,
      env: this.env,
      session,
      exitGraceMs: this.exitGraceMs,
      scheduler: this.scheduler,
    }).execute();
  }

  toolCallParser(): ToolCallParser {
    return new ClaudeToolCalls();
  }

  private sessionFor(request: RunRequest): ClaudeSession {
    if (request.resumeSessionId !== undefined) {
      return { kind: 'resume', id: request.resumeSessionId };
    }

    return { kind: 'new', id: this.env.uuid() };
  }
}
