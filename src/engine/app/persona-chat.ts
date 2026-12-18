import fs from 'node:fs';
import path from 'node:path';

import type { ClaudeFullMode, Persona, RunnerKind } from '../../config/schema.js';
import type { AgentRunner, RunChannel, RunOutcome } from '../../runners/runner.js';
import type { PersonaChat, PersonaChatOptions } from '../engine-contracts.js';

import { installDriverSignalHandlers } from '../driver/driver.js';
import { errorMessage, FactoryError } from '../errors.js';

export interface PersonaChatDeps {
  readonly runners: Record<RunnerKind, AgentRunner>;
  readonly claudeFullMode: ClaudeFullMode;
}

/** A PersonaChat over the persona's runner. ctrl-c during a send kills the agent before fac exits. */
export class RunnerPersonaChat implements PersonaChat {
  private readonly channel: RunChannel = {
    control: () => (this.stopped ? 'stop' : 'continue'),
    takeMessages: () => [],
  };
  private readonly logPath: string;
  private sending: Promise<string> | undefined;
  private sessionId: string | undefined;
  private stopped = false;

  constructor(
    private readonly deps: PersonaChatDeps,
    private readonly persona: Persona,
    private readonly options: PersonaChatOptions
  ) {
    this.logPath = path.join(options.dir, 'log.jsonl');
  }

  send(text: string): Promise<string> {
    this.sending = this.exchange(text);

    return this.sending;
  }

  async stop(): Promise<void> {
    this.stopped = true;
    await this.sending?.catch(() => undefined);
  }

  private async exchange(text: string): Promise<string> {
    if (this.stopped) {
      throw this.stoppedError();
    }
    const uninstall = installDriverSignalHandlers({ interrupt: () => this.stop() });

    try {
      return this.replyOf(await this.run(text));
    } catch (error) {
      throw error instanceof FactoryError ? error : this.failure(`failed: ${errorMessage(error)}`);
    } finally {
      uninstall();
    }
  }

  private failure(what: string): FactoryError {
    return new FactoryError(`The ${this.persona.name} agent ${what}. Its log: ${this.logPath}`);
  }

  private replyOf({ exitCode, sessionId, stopped, turnTexts }: RunOutcome): string {
    if (stopped) {
      throw this.stoppedError();
    }
    if (exitCode !== 0) {
      throw this.failure(`exited with code ${exitCode}`);
    }
    if (sessionId === undefined) {
      throw this.failure('ended without a session');
    }
    const reply = turnTexts.at(-1) ?? '';
    if (reply.trim() === '') {
      throw this.failure('ended without a reply');
    }
    this.sessionId = sessionId;

    return reply;
  }

  private run(text: string): Promise<RunOutcome> {
    const { persona, options } = this;
    if (this.sessionId === undefined) {
      fs.mkdirSync(options.dir, { recursive: true });
      fs.rmSync(this.logPath, { force: true });
    }

    return this.deps.runners[persona.runner].run({
      cwd: options.dir,
      systemPrompt: persona.prompt,
      firstMessage: text,
      model: persona.model,
      permissions: persona.permissions,
      claudeFullMode: this.deps.claudeFullMode,
      claudeExtensions: false,
      allowedTools: persona.allowedTools,
      addDirs: [],
      checkCommand: undefined,
      resumeSessionId: this.sessionId,
      sessionName: options.sessionName,
      logPath: this.logPath,
      channel: this.channel,
      onSessionId: () => undefined,
    });
  }

  private stoppedError(): FactoryError {
    return new FactoryError(`The ${this.persona.name} agent was stopped.`);
  }
}
