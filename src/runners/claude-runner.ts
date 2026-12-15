import type { RunnerKind } from '../config/schema.js';
import type { RuntimeEnv } from '../env/runtime-env.js';
import type { GroupProcess, ProcessLauncher } from '../process/process-launcher.js';
import { ClaudeChatParser } from './chat-parsers.js';
import type { AgentRunner, ChatLogParser, RunOutcome, RunRequest } from './runner.js';
import { buildClaudeArgs, claudeUserLine, parseClaudeLine, type ClaudeSession } from './claude-protocol.js';
import { readLines } from './line-reader.js';
import { formatClaudeLogLine } from './log-format.js';
import { RunLog } from './run-log.js';
import { UsageMeter } from './usage-meter.js';

import { DEFAULT_POLL_MS } from './run-timing.js';

export interface ClaudeRunnerOptions {
  launcher: ProcessLauncher;
  env: RuntimeEnv;
  claudePath?: string;
}

/**
 * One claude process per run, fed over stream-json stdin. Messages written mid-turn fold into the current turn,
 * so stdin stays open until a result arrives with nothing new to send.
 */
class ClaudeRun {
  private readonly turnTexts: string[] = [];
  private readonly log: RunLog;
  private readonly usage = new UsageMeter();
  private stdinOpen = true;
  private pauseRequested = false;
  private stopped = false;
  private groupKilled: Promise<void> | undefined;

  constructor(
    private readonly request: RunRequest,
    private readonly child: GroupProcess,
    private sessionId: string,
  ) {
    this.log = new RunLog(request.logPath);
  }

  async execute(): Promise<RunOutcome> {
    this.child.stdin.on('error', () => {
      this.stdinOpen = false;
    });
    // Nothing reads stderr; drain it so a chatty child cannot block on a full pipe.
    this.child.stderr.resume();
    this.send([this.request.firstMessage]);
    const timer = setInterval(() => this.poll(), this.request.pollMs ?? DEFAULT_POLL_MS);
    try {
      const [exitCode] = await Promise.all([this.child.exited, readLines(this.child.stdout, (line) => this.handleLine(line))]);
      await this.groupKilled;
      return {
        sessionId: this.sessionId,
        exitCode,
        turnTexts: this.turnTexts,
        stopped: this.stopped,
        tokens: this.usage.tokens(),
        sessionCostUsd: this.usage.sessionCostUsd(),
      };
    } finally {
      clearInterval(timer);
    }
  }

  private poll(): void {
    if (this.stopped) return;
    const control = this.request.channel.control();
    if (control === 'stop') {
      this.stop();
      return;
    }
    if (control === 'pause') this.pauseRequested = true;
    if (this.stdinOpen && !this.pauseRequested) this.send(this.request.channel.takeMessages());
  }

  private stop(): void {
    this.stopped = true;
    // The leader can exit before the rest of its group; run() must not return until every member is gone.
    this.groupKilled = this.child.kill();
  }

  private handleLine(raw: string): void {
    this.log.append(raw);
    const line = parseClaudeLine(raw);
    if (line.sessionId !== undefined && line.sessionId !== this.sessionId) {
      this.sessionId = line.sessionId;
      this.request.onSessionId(line.sessionId);
    }
    if (line.kind === 'result') {
      this.turnTexts.push(line.text);
      this.usage.addTokens(line.tokens);
      this.usage.reportSessionCost(line.sessionCostUsd);
      this.afterResult();
    }
  }

  private afterResult(): void {
    if (!this.stdinOpen) return;
    if (this.pauseRequested || !this.send(this.request.channel.takeMessages())) this.closeStdin();
  }

  private send(texts: readonly string[]): boolean {
    if (!this.stdinOpen) return false;
    for (const text of texts) {
      const line = claudeUserLine(text);
      this.log.append(line);
      this.child.stdin.write(`${line}\n`);
    }
    return texts.length > 0;
  }

  private closeStdin(): void {
    this.stdinOpen = false;
    this.child.stdin.end();
  }
}

export class ClaudeRunner implements AgentRunner {
  readonly kind: RunnerKind = 'claude';
  private readonly launcher: ProcessLauncher;
  private readonly env: RuntimeEnv;
  private readonly claudePath: string;

  constructor(options: ClaudeRunnerOptions) {
    this.launcher = options.launcher;
    this.env = options.env;
    this.claudePath = options.claudePath ?? 'claude';
  }

  async run(request: RunRequest): Promise<RunOutcome> {
    const session = this.sessionFor(request);
    request.onSessionId(session.id);
    const child = this.launcher.spawn(this.claudePath, buildClaudeArgs(request, session), { cwd: request.cwd });
    return new ClaudeRun(request, child, session.id).execute();
  }

  interactiveArgv(sessionId: string, sessionName: string): string[] {
    return [this.claudePath, '--resume', sessionId, '--name', sessionName];
  }

  formatLogLine(raw: string): string | undefined {
    return formatClaudeLogLine(raw);
  }

  chatParser(): ChatLogParser {
    return new ClaudeChatParser();
  }

  private sessionFor(request: RunRequest): ClaudeSession {
    if (request.resumeSessionId !== undefined) return { kind: 'resume', id: request.resumeSessionId };
    return { kind: 'new', id: this.env.uuid() };
  }
}
