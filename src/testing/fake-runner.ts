import fs from 'node:fs';
import path from 'node:path';

import type { RunnerKind } from '../config/schema.js';
import type {
  AgentChatItem,
  AgentRunner,
  ChatLogParser,
  ResumeFailure,
  RunOutcome,
  RunRequest,
} from '../runners/runner.js';
import type { RunTokens } from '../tasks/task-state.js';

import { parseJsonObject, stringField } from '../runners/json-line.js';

export interface ScriptedTurn {
  text: string;
  /** Task-folder relative path -> content, written before the turn ends; parent folders are created. */
  files?: Record<string, string>;
  /** Called while the turn is in progress, e.g. to append inbox events mid-run. */
  during?: (request: RunRequest) => Promise<void> | void;
}

/**
 * One scripted run. The first turn always runs; later turns run only in reply to messages taken from the channel.
 * Messages beyond the scripted turns get an echo turn.
 */
export interface ScriptedRun {
  turns: ScriptedTurn[];
  /** Called after the runner's last poll of the channel, just before the run returns. */
  after?: () => void;
  exitCode?: number;
  retryAtMs?: number;
  /** Returned as RunOutcome.tokens. */
  tokens?: RunTokens;
  /** Returned as RunOutcome.sessionCostUsd. */
  sessionCostUsd?: number;
  /** Returned as RunOutcome.budgetReached. */
  budgetReached?: true;
  /** Returned as RunOutcome.note. */
  note?: string;
  /** The resume fails: turns[0].during runs, no message is taken, the run exits with exitCode ?? 1. */
  resumeFailure?: ResumeFailure;
}

export interface RecordedRun {
  request: RunRequest;
  sessionId: string;
  /** Message batches taken from the channel, one per follow-up turn. */
  messages: string[][];
}

/** An AgentRunner that plays back scripted runs instead of calling an LLM CLI. */
export class FakeRunner implements AgentRunner {
  readonly runs: RecordedRun[] = [];
  get remaining(): number {
    return this.script.length;
  }

  private readonly script: ScriptedRun[] = [];

  private sessions = 0;

  constructor(readonly kind: RunnerKind = 'claude') {}

  /** Each logged turn ({"text": ...}) becomes one text item; each {"tool": ...} line one tool item. */
  chatParser(): ChatLogParser {
    const items: AgentChatItem[] = [];

    return {
      add(raw) {
        const record = parseJsonObject(raw);
        const text = record === undefined ? undefined : stringField(record, 'text');
        const tool = record === undefined ? undefined : stringField(record, 'tool');
        if (text !== undefined) {
          items.push({ kind: 'text', text });
        }
        if (tool !== undefined) {
          items.push({ kind: 'tool', text: tool });
        }
      },
      items: () => [...items],
    };
  }

  /** Queues runs in the order the driver will start them. */
  enqueue(...runs: ScriptedRun[]): this {
    this.script.push(...runs);

    return this;
  }

  formatLogLine(raw: string): string | undefined {
    return raw;
  }

  interactiveArgv(sessionId: string, sessionName: string, model?: string): string[] {
    return [
      'fake-agent',
      '--resume',
      sessionId,
      '--name',
      sessionName,
      ...(model === undefined ? [] : ['--model', model]),
    ];
  }

  async run(request: RunRequest): Promise<RunOutcome> {
    const scripted = this.script.shift();
    if (scripted === undefined) {
      throw new Error(`FakeRunner: no scripted run left for: ${request.firstMessage.slice(0, 80)}`);
    }
    const sessionId = request.resumeSessionId ?? this.nextSessionId();
    const recorded: RecordedRun = { request, sessionId, messages: [] };
    this.runs.push(recorded);
    request.onSessionId(sessionId);

    const outcome =
      scripted.resumeFailure === undefined
        ? await this.playTurns(scripted, recorded)
        : await this.playFailedResume(scripted, request);

    scripted.after?.();

    return outcome;
  }

  private nextSessionId(): string {
    this.sessions += 1;

    return `fake-session-${this.sessions}`;
  }

  private async playFailedResume(scripted: ScriptedRun, request: RunRequest): Promise<RunOutcome> {
    if (request.resumeSessionId === undefined) {
      throw new Error('FakeRunner: resumeFailure needs a run that resumes a session');
    }
    await scripted.turns[0]?.during?.(request);
    const stopped = request.channel.control() === 'stop';

    return {
      sessionId: request.resumeSessionId,
      exitCode: stopped ? 143 : (scripted.exitCode ?? 1),
      turnTexts: [],
      stopped,
      tokens: scripted.tokens,
      sessionCostUsd: scripted.sessionCostUsd,
      resumeFailure: scripted.resumeFailure,
    };
  }

  private async playTurn(turn: ScriptedTurn, request: RunRequest): Promise<void> {
    await turn.during?.(request);
    const taskDir = request.addDirs[0];

    for (const [name, content] of Object.entries(turn.files ?? {})) {
      if (taskDir === undefined) {
        throw new Error('FakeRunner: request has no task folder in addDirs');
      }
      const file = path.join(taskDir, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
    }
    fs.mkdirSync(path.dirname(request.logPath), { recursive: true });
    fs.appendFileSync(request.logPath, `${JSON.stringify({ text: turn.text })}\n`);
  }

  private async playTurns(scripted: ScriptedRun, recorded: RecordedRun): Promise<RunOutcome> {
    const { request } = recorded;
    const turnTexts: string[] = [];

    const outcome = (stopped: boolean): RunOutcome => ({
      sessionId: recorded.sessionId,
      exitCode: stopped ? 143 : (scripted.exitCode ?? 0),
      turnTexts,
      stopped,
      tokens: scripted.tokens,
      sessionCostUsd: scripted.sessionCostUsd,
      retryAtMs: scripted.retryAtMs,
      ...(scripted.budgetReached === undefined ? {} : { budgetReached: scripted.budgetReached }),
      ...(scripted.note === undefined ? {} : { note: scripted.note }),
    });

    for (let index = 0; ; index += 1) {
      const turn = scripted.turns[index] ?? { text: 'Received.' };
      await this.playTurn(turn, request);
      turnTexts.push(turn.text);

      const control = request.channel.control();
      if (control === 'stop') {
        return outcome(true);
      }
      if (control === 'pause') {
        return outcome(false);
      }
      const messages = request.channel.takeMessages();
      if (messages.length === 0) {
        return outcome(false);
      }
      recorded.messages.push(messages);
    }
  }
}
