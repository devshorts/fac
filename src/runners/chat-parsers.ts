import type { JsonObject } from '../json/json-object.js';
import type { AgentChatItem, ChatLogParser } from './runner.js';

import { type AgyStep, parseAgyLine } from './agy-protocol.js';
import { objectArrayField, objectField, parseJsonObject, stringField } from './json-line.js';
import { claudeTaskNotification, claudeToolSummary } from './log-format.js';

function claudeBlockItem(block: JsonObject): AgentChatItem | undefined {
  const type = stringField(block, 'type');
  const text = stringField(block, 'text') ?? '';
  if (type === 'text' && text.trim().length > 0) {
    return { kind: 'text', text };
  }
  if (type === 'tool_use') {
    return { kind: 'tool', text: claudeToolSummary(block) };
  }

  return undefined;
}

/** Assistant text and tool calls from claude stream-json; thinking, tool output and results are left out. */
export class ClaudeChatParser implements ChatLogParser {
  private readonly collected: AgentChatItem[] = [];

  add(raw: string): void {
    const record = parseJsonObject(raw);
    if (record === undefined) {
      return;
    }
    const notification = claudeTaskNotification(record);
    if (notification !== undefined) {
      this.collected.push({ kind: 'tool', text: notification });
    }
    if (stringField(record, 'type') !== 'assistant') {
      return;
    }
    const message = objectField(record, 'message');
    if (message === undefined) {
      return;
    }

    for (const block of objectArrayField(message, 'content')) {
      const item = claudeBlockItem(block);
      if (item !== undefined) {
        this.collected.push(item);
      }
    }
  }

  items(): AgentChatItem[] {
    return [...this.collected];
  }
}

interface AgyEntry {
  kind: AgentChatItem['kind'];
  text: string;
}

/** Response steps (deltas joined) and tool starts from agy stream-json. Each init starts a new turn. */
export class AgyChatParser implements ChatLogParser {
  private readonly entries = new Map<string, AgyEntry>();
  private turn = 0;

  add(raw: string): void {
    const line = parseAgyLine(raw);
    if (line.kind === 'init') {
      this.turn += 1;

      return;
    }
    if (line.kind === 'step') {
      this.addStep(line.step);
    }
  }

  items(): AgentChatItem[] {
    return [...this.entries.values()].filter(entry => entry.text.trim().length > 0).map(entry => ({ ...entry }));
  }

  private addStep(step: AgyStep): void {
    const key = `${this.turn}:${step.index}`;
    if (step.type === 'agent_response') {
      const entry = this.entries.get(key) ?? { kind: 'text', text: '' };
      entry.text += step.textDelta;
      this.entries.set(key, entry);

      return;
    }
    if (step.type === 'tool' && step.toolName !== undefined && !this.entries.has(key)) {
      this.entries.set(key, { kind: 'tool', text: step.toolName });
    }
  }
}
