import type { RunnerKind } from '../config/schema.js';
import type { RuntimeEnv } from '../env/runtime-env.js';
import type { GroupProcess, ProcessLauncher } from '../process/process-launcher.js';
import type { AgentRunner, ChatLogParser, ResumeFailure, RunOutcome, RunRequest } from './runner.js';

import { type ScheduledTimer, systemTimerScheduler, type TimerScheduler } from '../env/timer-scheduler.js';
import { ClaudeChatParser } from './chat-parsers.js';
import {
  buildClaudeArgs,
  type ClaudeLine,
  claudeRunEnv,
  type ClaudeSession,
  claudeUserLine,
  parseClaudeLine,
  RESUME_TARGET_NOT_FOUND,
} from './claude-protocol.js';
import { readLines } from './line-reader.js';
import { formatClaudeLogLine } from './log-format.js';
import { RunLog } from './run-log.js';
import { DEFAULT_POLL_MS } from './run-timing.js';
import { UsageMeter } from './usage-meter.js';

export const DEFAULT_EXIT_GRACE_MS = 60_000;

export interface ClaudeRunnerOptions {
  launcher: ProcessLauncher;
  env: RuntimeEnv;
  claudePath?: string;
  /** Merged over the launcher's environment for every run. */
  processEnv?: Record<string, string>;
  /** ms after the last non-keep_alive line, once stdin is closed and a result arrived. Default DEFAULT_EXIT_GRACE_MS. */
  exitGraceMs?: number;
  scheduler?: TimerScheduler;
}

export function exitGraceNote(graceMs: number, lastResultIsError: boolean): string {
  const lastResult = lastResultIsError ? 'its last result, which was an error' : 'its last result';

  return `claude did not exit after ${lastResult}; fac ended it after ${Math.round(graceMs / 1000)}s`;
}

interface ClaudeRunInput {
  request: RunRequest;
  child: GroupProcess;
  session: ClaudeSession;
  exitGraceMs: number;
  scheduler: TimerScheduler;
}

type ClaudeResultLine = Extract<ClaudeLine, { kind: 'result' }>;

/**
 * One claude process per run, fed over stream-json stdin. Messages written mid-turn fold into the current turn,
 * so stdin stays open until a result arrives with nothing new to send. Claude can stay alive after its last result
 * (writing only keep_alive lines), so once stdin is closed an exit grace timer ends a child that goes quiet.
 * A resume can fail because claude no longer has the session, so messages stay in the channel until claude reports it.
 */
class ClaudeRun {
  /** True until claude shows that the session to resume exists, with its init line or a result. */
  private awaitingResume: boolean;
  private budgetReached = false;
  private readonly child: GroupProcess;
  private endedByGrace = false;
  private exited = false;
  private readonly exitGraceMs: number;
  private graceTimer: ScheduledTimer | undefined;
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
  private readonly turnTexts: string[] = [];
  private readonly usage = new UsageMeter();

  constructor(input: ClaudeRunInput) {
    this.request = input.request;
    this.child = input.child;
    this.sessionId = input.session.id;
    this.awaitingResume = input.session.kind === 'resume';
    this.exitGraceMs = input.exitGraceMs;
    this.scheduler = input.scheduler;
    this.log = new RunLog(input.request.logPath);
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
      this.graceTimer?.cancel();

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
        ...(this.endedByGrace ? { note: this.graceNote() } : {}),
      };
    } finally {
      clearInterval(timer);
      this.graceTimer?.cancel();
    }
  }

  private afterResult(): void {
    if (!this.stdinOpen) {
      return;
    }
    if (this.pauseRequested || !this.send(this.request.channel.takeMessages())) {
      this.closeStdin();
    }
  }

  private armExitGrace(): void {
    this.graceTimer?.cancel();
    this.graceTimer = undefined;
    if (this.stdinOpen || this.seenResults.size === 0 || this.groupKilled !== undefined || this.exited) {
      return;
    }

    this.graceTimer = this.scheduler.schedule(this.exitGraceMs, () => {
      this.endAfterGrace();
    });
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

  private endAfterGrace(): void {
    if (this.exited || this.groupKilled !== undefined) {
      return;
    }
    this.endedByGrace = true;
    this.log.appendNote(this.graceNote());
    this.groupKilled = this.child.kill();
  }

  /** Ends the input without taking the channel's messages, so they stay for the next run. */
  private endInput(): void {
    if (this.stdinOpen) {
      this.closeStdin();
    }
  }

  /** Why the session to resume never started, once the process has exited; undefined when it did or the session is new. */
  private failedResume(): ResumeFailure | undefined {
    return this.resumeFailure ?? (this.awaitingResume ? 'not-started' : undefined);
  }

  /** A failed resume never counts as a success, even when claude exits with 0. */
  private finalExitCode(childExitCode: number): number {
    if (this.failedResume() !== undefined) {
      return childExitCode === 0 ? 1 : childExitCode;
    }

    return this.endedByGrace ? this.graceExitCode() : childExitCode;
  }

  /** The code of a killed child says nothing about the work, so the last result decides. */
  private graceExitCode(): number {
    return this.lastResultIsError ? 1 : 0;
  }

  private graceNote(): string {
    return exitGraceNote(this.exitGraceMs, this.lastResultIsError);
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
    if (line.kind === 'init') {
      this.awaitingResume = false;
    }
    if (line.kind === 'result') {
      this.countResult(line);
    }
    this.armExitGrace();
  }

  private poll(): void {
    if (this.stopped) {
      return;
    }
    const control = this.request.channel.control();
    if (control === 'stop') {
      this.stop();

      return;
    }
    if (control === 'pause') {
      this.pauseRequested = true;
    }
    if (this.stdinOpen && !this.pauseRequested && !this.awaitingResume) {
      this.send(this.request.channel.takeMessages());
    }
  }

  private send(texts: readonly string[]): boolean {
    if (!this.stdinOpen) {
      return false;
    }

    for (const text of texts) {
      const line = claudeUserLine(text);
      this.log.append(line);
      this.child.stdin.write(`${line}\n`);
    }

    return texts.length > 0;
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
      session,
      exitGraceMs: this.exitGraceMs,
      scheduler: this.scheduler,
    }).execute();
  }

  private sessionFor(request: RunRequest): ClaudeSession {
    if (request.resumeSessionId !== undefined) {
      return { kind: 'resume', id: request.resumeSessionId };
    }

    return { kind: 'new', id: this.env.uuid() };
  }
}
