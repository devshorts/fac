import type { JsonObject } from '../json/json-object.js';
import type { ToolCallLine, ToolCallParser, ToolCallTiming } from './runner.js';

import { type AgyLine, parseAgyLine } from './agy-protocol.js';
import { objectArrayField, objectField, parseJsonObject, stringField } from './json-line.js';
import { claudeToolSummary } from './log-format.js';
import { logLineTimestampMs } from './log-stamp.js';
import { ToolCallLedger } from './tool-call-ledger.js';

function contentBlocks(record: JsonObject, type: string): JsonObject[] {
  const message = objectField(record, 'message');

  return message === undefined
    ? []
    : objectArrayField(message, 'content').filter(block => stringField(block, 'type') === type);
}

/** One claude line as ClaudeToolCalls read it. */
export interface ClaudeToolCallLine extends ToolCallLine {
  /** The parsed line; undefined when it is not a JSON object. */
  readonly record: JsonObject | undefined;
  /** Index into calls() of each tool_use block of `record` (by object identity) that started a call. */
  readonly callIndexes: ReadonlyMap<JsonObject, number>;
}

/** claude: a tool_use block starts a call; the tool_result with the same tool_use_id in a later user line ends it. */
export class ClaudeToolCalls implements ToolCallParser {
  private readonly ledger = new ToolCallLedger();
  private lines = 0;
  private readonly open = new Map<string, number>();

  add(raw: string): ClaudeToolCallLine {
    const line = this.lines;
    this.lines += 1;
    const record = parseJsonObject(raw);
    const callIndexes = new Map<JsonObject, number>();
    const type = record === undefined ? undefined : stringField(record, 'type');
    if (record !== undefined && type === 'user') {
      this.finishResults(record, logLineTimestampMs(record));
    }
    if (record !== undefined && type === 'assistant') {
      for (const block of contentBlocks(record, 'tool_use')) {
        callIndexes.set(block, this.startCall(line, block, logLineTimestampMs(record)));
      }
    }

    return { record, callIndexes, started: [...callIndexes.values()] };
  }

  calls(): ToolCallTiming[] {
    return this.ledger.calls();
  }

  private finishResults(record: JsonObject, atMs: number | undefined): void {
    for (const block of contentBlocks(record, 'tool_result')) {
      const id = stringField(block, 'tool_use_id');
      const index = id === undefined ? undefined : this.open.get(id);
      if (id !== undefined && index !== undefined) {
        this.open.delete(id);
        this.ledger.finish(index, atMs);
      }
    }
  }

  private startCall(line: number, block: JsonObject, atMs: number | undefined): number {
    const index = this.ledger.start(line, claudeToolSummary(block), atMs);
    const id = stringField(block, 'id');
    if (id !== undefined) {
      this.open.set(id, index);
    }

    return index;
  }
}

/** One agy line as AgyToolCalls read it. */
export interface AgyToolCallLine extends ToolCallLine {
  readonly parsed: AgyLine;
  /** Identity of the step within the run, e.g. "2:5" for step_index 5 of the second turn; undefined for non-step lines. */
  readonly stepKey: string | undefined;
}

/**
 * agy: a tool step first seen ACTIVE starts a call; the first later line of the same step (turn and step_index) in
 * any other state ends it. Each init starts a new turn.
 */
export class AgyToolCalls implements ToolCallParser {
  private readonly ledger = new ToolCallLedger();
  private lines = 0;
  private readonly open = new Map<string, number>();
  private readonly seen = new Set<string>();
  private turn = 0;

  add(raw: string): AgyToolCallLine {
    const line = this.lines;
    this.lines += 1;
    const parsed = parseAgyLine(raw);
    if (parsed.kind === 'init') {
      this.turn += 1;
    }
    if (parsed.kind !== 'step') {
      return { parsed, stepKey: undefined, started: [] };
    }
    const { step } = parsed;
    const stepKey = `${this.turn}:${step.index}`;
    if (step.type !== 'tool') {
      return { parsed, stepKey, started: [] };
    }
    const atMs = logLineTimestampMs(parseJsonObject(raw) ?? {});
    const { toolName } = step;
    if (!this.seen.has(stepKey) && toolName !== undefined) {
      this.seen.add(stepKey);
      const started = step.state === 'ACTIVE' ? [this.startCall(stepKey, { line, summary: toolName, atMs })] : [];

      return { parsed, stepKey, started };
    }
    this.finishCall(stepKey, step.state, atMs);

    return { parsed, stepKey, started: [] };
  }

  calls(): ToolCallTiming[] {
    return this.ledger.calls();
  }

  private finishCall(stepKey: string, state: string, atMs: number | undefined): void {
    const index = this.open.get(stepKey);
    if (index !== undefined && state !== 'ACTIVE') {
      this.open.delete(stepKey);
      this.ledger.finish(index, atMs);
    }
  }

  private startCall(stepKey: string, start: { line: number; summary: string; atMs: number | undefined }): number {
    const index = this.ledger.start(start.line, start.summary, start.atMs);
    this.open.set(stepKey, index);

    return index;
  }
}
