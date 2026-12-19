import type { RunnerKind } from '../config/schema.js';
import type { RuntimeEnv } from '../env/runtime-env.js';
import type { GroupProcess, ProcessLauncher } from '../process/process-launcher.js';
import type { AgentRunner, ChatLogParser, RunOutcome, RunRequest, ToolCallParser } from './runner.js';

import { AgyTurnText, buildAgyArgs, parseAgyLine } from './agy-protocol.js';
import { AgyChatParser } from './chat-parsers.js';
import { readLines } from './line-reader.js';
import { formatAgyLogLine } from './log-format.js';
import { RunLog } from './run-log.js';
import { DEFAULT_POLL_MS } from './run-timing.js';
import { AgyToolCalls } from './tool-call-parsers.js';
import { UsageMeter } from './usage-meter.js';

export interface AgyRunnerOptions {
  launcher: ProcessLauncher;
  env: RuntimeEnv;
  agyPath?: string;
}

/** One agy process per turn; messages that arrive during a turn become the next turn. */
class AgyConversation {
  /** True until an init or step line shows that the conversation to resume started. */
  private awaitingResume: boolean;
  private conversationId: string | undefined;
  private exitCode = 0;
  private readonly log: RunLog;
  private pauseRequested = false;
  private stopped = false;
  private readonly turnTexts: string[] = [];
  private readonly usage = new UsageMeter();

  constructor(
    private readonly request: RunRequest,
    private readonly launcher: ProcessLauncher,
    private readonly agyPath: string,
    env: RuntimeEnv
  ) {
    this.log = new RunLog(request.logPath, env);
    this.conversationId = request.resumeSessionId;
    this.awaitingResume = request.resumeSessionId !== undefined;
  }

  async execute(): Promise<RunOutcome> {
    if (this.conversationId !== undefined) {
      this.request.onSessionId(this.conversationId);
    }
    let message: string | undefined = this.openingMessage();
    while (message !== undefined) {
      this.exitCode = await this.runTurn(message);
      message = this.nextMessage();
    }

    return {
      sessionId: this.conversationId,
      exitCode: this.awaitingResume && this.exitCode === 0 ? 1 : this.exitCode,
      turnTexts: this.turnTexts,
      stopped: this.stopped,
      tokens: this.usage.tokens(),
      sessionCostUsd: undefined,
      ...(this.awaitingResume ? { resumeFailure: 'not-started' } : {}),
    };
  }

  private handleLine(raw: string, turn: AgyTurnText): void {
    this.log.append(raw);
    const line = parseAgyLine(raw);
    if (line.kind === 'init' || line.kind === 'step') {
      this.awaitingResume = false;
    }
    if (line.kind === 'step') {
      turn.add(line.step);
    }
    if (line.kind === 'result') {
      this.usage.addTokens(line.tokens);
    }
    if (line.kind === 'init' && line.conversationId !== this.conversationId) {
      this.conversationId = line.conversationId;
      this.request.onSessionId(line.conversationId);
    }
  }

  private nextMessage(): string | undefined {
    if (this.stopped || this.pauseRequested || this.awaitingResume || this.exitCode !== 0) {
      return undefined;
    }
    const control = this.request.channel.control();
    if (control === 'stop') {
      this.stopped = true;
    }
    if (control !== 'continue') {
      return undefined;
    }
    const messages = this.request.channel.takeMessages();

    return messages.length > 0 ? messages.join('\n\n') : undefined;
  }

  private openingMessage(): string {
    const { systemPrompt, firstMessage, resumeSessionId } = this.request;
    if (resumeSessionId !== undefined || systemPrompt.length === 0) {
      return firstMessage;
    }

    return `${systemPrompt}\n\n${firstMessage}`;
  }

  private poll(child: GroupProcess): void {
    if (this.stopped) {
      return;
    }
    const control = this.request.channel.control();
    if (control === 'pause') {
      this.pauseRequested = true;
    }
    if (control === 'stop') {
      this.stopped = true;
      void child.kill();
    }
  }

  private async runTurn(message: string): Promise<number> {
    const args = buildAgyArgs({ message, request: this.request, conversationId: this.conversationId });
    const child = this.launcher.spawn(this.agyPath, args, { cwd: this.request.cwd });
    child.stdin.end();
    // Nothing reads stderr; drain it so a chatty child cannot block on a full pipe.
    child.stderr.resume();
    const turn = new AgyTurnText();

    const timer = setInterval(() => {
      this.poll(child);
    }, this.request.pollMs ?? DEFAULT_POLL_MS);

    try {
      const [exitCode] = await Promise.all([
        child.exited,
        readLines(child.stdout, line => {
          this.handleLine(line, turn);
        }),
      ]);

      if (!this.stopped && !this.awaitingResume) {
        this.turnTexts.push(turn.text());
      }

      return exitCode;
    } finally {
      clearInterval(timer);
    }
  }
}

export class AgyRunner implements AgentRunner {
  readonly kind: RunnerKind = 'agy';
  private readonly agyPath: string;
  private readonly env: RuntimeEnv;
  private readonly launcher: ProcessLauncher;

  constructor(options: AgyRunnerOptions) {
    this.launcher = options.launcher;
    this.env = options.env;
    this.agyPath = options.agyPath ?? 'agy';
  }

  chatParser(): ChatLogParser {
    return new AgyChatParser();
  }

  formatLogLine(raw: string): string | undefined {
    return formatAgyLogLine(raw);
  }

  interactiveArgv(sessionId: string): string[] {
    return [this.agyPath, '--conversation', sessionId];
  }

  run(request: RunRequest): Promise<RunOutcome> {
    return new AgyConversation(request, this.launcher, this.agyPath, this.env).execute();
  }

  toolCallParser(): ToolCallParser {
    return new AgyToolCalls();
  }
}
