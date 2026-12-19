import type { JsonObject } from '../json/json-object.js';
import type { AgyStep } from './agy-protocol.js';
import type { AgentChatItem, ChatLogParser, ToolCallTiming } from './runner.js';

import { objectArrayField, objectField, stringField } from './json-line.js';
import { claudeTaskNotification, claudeToolSummary } from './log-format.js';
import { AgyToolCalls, ClaudeToolCalls } from './tool-call-parsers.js';

/** A chat item whose duration is read from its tool call, if it has one, each time items() runs. */
interface ParsedItem {
  readonly kind: AgentChatItem['kind'];
  text: string;
  readonly callIndex: number | undefined;
}

function chatItem(entry: ParsedItem, calls: readonly ToolCallTiming[]): AgentChatItem {
  const durationMs = entry.callIndex === undefined ? undefined : calls[entry.callIndex]?.durationMs;

  return { kind: entry.kind, text: entry.text, ...(durationMs === undefined ? {} : { durationMs }) };
}

/** Assistant text and tool calls from claude stream-json; thinking, tool output and results are left out. */
export class ClaudeChatParser implements ChatLogParser {
  private readonly collected: ParsedItem[] = [];
  private readonly toolCalls = new ClaudeToolCalls();

  add(raw: string): void {
    const { record, callIndexes } = this.toolCalls.add(raw);
    if (record === undefined) {
      return;
    }
    const notification = claudeTaskNotification(record);
    if (notification !== undefined) {
      this.collected.push({ kind: 'tool', text: notification, callIndex: undefined });
    }
    if (stringField(record, 'type') !== 'assistant') {
      return;
    }
    const message = objectField(record, 'message');
    if (message === undefined) {
      return;
    }

    for (const block of objectArrayField(message, 'content')) {
      if (stringField(block, 'type') === 'tool_use') {
        this.collected.push({ kind: 'tool', text: claudeToolSummary(block), callIndex: callIndexes.get(block) });
      } else {
        this.addText(block);
      }
    }
  }

  items(): AgentChatItem[] {
    const calls = this.toolCalls.calls();

    return this.collected.map(entry => chatItem(entry, calls));
  }

  private addText(block: JsonObject): void {
    const text = stringField(block, 'text') ?? '';
    if (stringField(block, 'type') === 'text' && text.trim().length > 0) {
      this.collected.push({ kind: 'text', text, callIndex: undefined });
    }
  }
}

/** Response steps (deltas joined) and tool starts from agy stream-json. Each init starts a new turn. */
export class AgyChatParser implements ChatLogParser {
  private readonly entries = new Map<string, ParsedItem>();
  private readonly toolCalls = new AgyToolCalls();

  add(raw: string): void {
    const { parsed, stepKey, started } = this.toolCalls.add(raw);
    if (parsed.kind === 'step' && stepKey !== undefined) {
      this.addStep(parsed.step, { stepKey, callIndex: started[0] });
    }
  }

  items(): AgentChatItem[] {
    const calls = this.toolCalls.calls();

    return [...this.entries.values()]
      .filter(entry => entry.text.trim().length > 0)
      .map(entry => chatItem(entry, calls));
  }

  private addStep(step: AgyStep, at: { stepKey: string; callIndex: number | undefined }): void {
    if (step.type === 'agent_response') {
      const entry = this.entries.get(at.stepKey) ?? { kind: 'text', text: '', callIndex: undefined };
      entry.text += step.textDelta;
      this.entries.set(at.stepKey, entry);

      return;
    }
    if (step.type === 'tool' && step.toolName !== undefined && !this.entries.has(at.stepKey)) {
      this.entries.set(at.stepKey, { kind: 'tool', text: step.toolName, callIndex: at.callIndex });
    }
  }
}
