import fs from 'node:fs';

import type { RunChannel, RunControl } from '../../runners/runner.js';

import { parseClaudeLine } from '../../runners/claude-protocol.js';
import { objectArrayField, objectField, parseJsonObject, stringField } from '../../runners/json-line.js';

export interface LogTriggeredChannelInput {
  /** The request's logPath; read on every channel call (the runner polls every pollMs). */
  logPath: string;
  /** True for the first raw log line that should fire the trigger. */
  trigger: (rawLine: string) => boolean;
  /** Handed out once, on the first takeMessages() after the trigger fires. Default []. */
  messages?: readonly string[];
  /** Returned by control() after the trigger fires. Default 'continue'. */
  controlAfter?: RunControl;
}

/** RunChannel that stays silent until a matching line reaches the run log, then sends its messages or control once. */
export class LogTriggeredChannel implements RunChannel {
  get fired(): boolean {
    return this.checkTrigger();
  }

  private hasFired = false;

  private readonly pending: string[];

  constructor(private readonly input: LogTriggeredChannelInput) {
    this.pending = [...(input.messages ?? [])];
  }

  control(): RunControl {
    return this.checkTrigger() ? (this.input.controlAfter ?? 'continue') : 'continue';
  }

  takeMessages(): string[] {
    return this.checkTrigger() ? this.pending.splice(0) : [];
  }

  private checkTrigger(): boolean {
    if (!this.hasFired) {
      this.hasFired = this.logLines().some(this.input.trigger);
    }

    return this.hasFired;
  }

  private logLines(): string[] {
    if (!fs.existsSync(this.input.logPath)) {
      return [];
    }

    return fs.readFileSync(this.input.logPath, 'utf8').split('\n');
  }
}

export function isClaudeInitLine(raw: string): boolean {
  return parseClaudeLine(raw).kind === 'init';
}

export function isClaudeToolUseLine(raw: string): boolean {
  const record = parseJsonObject(raw);
  if (record === undefined || stringField(record, 'type') !== 'assistant') {
    return false;
  }
  const message = objectField(record, 'message');
  if (message === undefined) {
    return false;
  }

  return objectArrayField(message, 'content').some(entry => stringField(entry, 'type') === 'tool_use');
}
