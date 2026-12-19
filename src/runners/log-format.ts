import type { JsonObject } from '../json/json-object.js';

import { formatClockSeconds, parseTimestamp } from '../views/timestamp-labels.js';
import { parseAgyLine } from './agy-protocol.js';
import { objectArrayField, objectField, parseJsonObject, stringField } from './json-line.js';

const TEXT_LIMIT = 200;
const INPUT_LIMIT = 80;
const SUMMARY_KEYS = ['command', 'file_path', 'path', 'pattern', 'url', 'query', 'description', 'prompt'];

export function shortText(text: string, limit: number = TEXT_LIMIT): string {
  const line =
    text
      .split('\n')
      .find(candidate => candidate.trim().length > 0)
      ?.trim() ?? '';

  return line.length > limit ? `${line.slice(0, limit - 3)}...` : line;
}

function nonEmpty(text: string): string | undefined {
  return text.length > 0 ? text : undefined;
}

/** The text of a line fac wrote through RunLog.appendNote; undefined for every other line. */
function facNoteText(record: JsonObject): string | undefined {
  if (stringField(record, 'type') !== 'fac_note') {
    return undefined;
  }

  return nonEmpty(stringField(record, 'text') ?? '');
}

function summarizeToolInput(input: JsonObject | undefined): string {
  if (input === undefined) {
    return '';
  }
  const key = SUMMARY_KEYS.find(candidate => typeof input[candidate] === 'string');
  const fallback = Object.values(input).find((value): value is string => typeof value === 'string');
  const value = key === undefined ? fallback : stringField(input, key);

  return value === undefined ? '' : shortText(value, INPUT_LIMIT);
}

/** `<tool name> <short input summary>` for a claude tool_use block. */
export function claudeToolSummary(block: JsonObject): string {
  const summary = summarizeToolInput(objectField(block, 'input'));

  return `${stringField(block, 'name') ?? '?'}${summary.length > 0 ? ` ${summary}` : ''}`;
}

function formatClaudeBlock(block: JsonObject): string | undefined {
  const type = stringField(block, 'type');
  if (type === 'text') {
    return nonEmpty(shortText(stringField(block, 'text') ?? ''));
  }
  if (type === 'tool_use') {
    return `tool: ${claudeToolSummary(block)}`;
  }

  return undefined;
}

function formatClaudeAssistant(record: JsonObject): string | undefined {
  const message = objectField(record, 'message');
  if (message === undefined) {
    return undefined;
  }

  const parts = objectArrayField(message, 'content')
    .map(formatClaudeBlock)
    .filter((part): part is string => part !== undefined);

  return parts.length > 0 ? parts.join(' | ') : undefined;
}

function userText(message: JsonObject): string {
  const content = message.content;
  if (typeof content === 'string') {
    return content;
  }
  const texts = objectArrayField(message, 'content').filter(block => stringField(block, 'type') === 'text');

  return texts.map(block => stringField(block, 'text') ?? '').join('\n');
}

function formatClaudeUser(record: JsonObject): string | undefined {
  const message = objectField(record, 'message');
  if (message === undefined) {
    return undefined;
  }
  const text = shortText(userText(message));

  return text.length > 0 ? `you: ${text}` : undefined;
}

function formatClaudeResult(record: JsonObject): string {
  const label = record.is_error === true ? 'result (error)' : 'result';

  return `${label}: ${shortText(stringField(record, 'result') ?? stringField(record, 'subtype') ?? '')}`;
}

export function claudeTaskNotification(record: JsonObject): string | undefined {
  if (stringField(record, 'type') !== 'system' || stringField(record, 'subtype') !== 'task_notification') {
    return undefined;
  }
  const id = stringField(record, 'task_id');
  const status = stringField(record, 'status');
  const summary = stringField(record, 'summary');

  return id && status && summary ? shortText(`task ${id} (${status}): ${summary}`) : undefined;
}

/** Shows assistant text, tool calls, user messages, results and fac notes; hides init, rate limits, thinking, tool output. */
export function formatClaudeLogLine(raw: string): string | undefined {
  const record = parseJsonObject(raw);
  if (record === undefined) {
    return nonEmpty(shortText(raw));
  }
  const type = stringField(record, 'type');
  if (type === 'assistant') {
    return formatClaudeAssistant(record);
  }
  if (type === 'user') {
    return formatClaudeUser(record);
  }
  if (type === 'result') {
    return formatClaudeResult(record);
  }

  return claudeTaskNotification(record) ?? facNoteText(record);
}

/** Shows response text, tool starts, user input and fac notes; hides init, thinking and step completions. */
export function formatAgyLogLine(raw: string): string | undefined {
  const line = parseAgyLine(raw);
  if (line.kind !== 'step') {
    const record = parseJsonObject(raw);

    return record === undefined ? nonEmpty(shortText(raw)) : facNoteText(record);
  }
  const { step } = line;
  const text = shortText(step.textDelta);
  if (step.type === 'agent_response') {
    return nonEmpty(text);
  }
  if (step.type === 'user_input') {
    return text.length > 0 ? `you: ${text}` : undefined;
  }
  if (step.type === 'tool' && step.state === 'ACTIVE' && step.toolName !== undefined) {
    return `tool: ${step.toolName}${text.length > 0 ? ` ${shortText(text, INPUT_LIMIT)}` : ''}`;
  }

  return undefined;
}

interface CommandLogRecord {
  readonly stream: string | undefined;
  readonly text: string;
  /** Canonical ISO UTC; undefined in logs written before lines were stamped, or when invalid. */
  readonly at: string | undefined;
}

function parseCommandLogLine(raw: string): CommandLogRecord | undefined {
  const record = parseJsonObject(raw);
  if (record === undefined) {
    return undefined;
  }

  const at = stringField(record, 'at');

  return {
    stream: stringField(record, 'stream'),
    text: stringField(record, 'text') ?? '',
    at: at === undefined ? undefined : parseTimestamp(at),
  };
}

/** Shell output lines logged as {"stream":"stdout"|"stderr","text":"...","at"?:"<ISO>"}; `HH:MM:SS ` leads when `at` is set. */
export function formatCommandLogLine(raw: string): string | undefined {
  const record = parseCommandLogLine(raw);
  if (record === undefined) {
    return nonEmpty(shortText(raw));
  }
  const text = shortText(record.text);
  if (text.length === 0) {
    return undefined;
  }

  const line = record.stream === 'stderr' ? `stderr: ${text}` : text;

  return record.at === undefined ? line : `${formatClockSeconds(record.at)} ${line}`;
}

/** The full text of a command log line; undefined for unparsable lines. */
export function commandLogText(raw: string): string | undefined {
  return parseCommandLogLine(raw)?.text;
}

/** The full text of a stderr command log line; undefined for stdout and unparsable lines. */
export function commandLogStderr(raw: string): string | undefined {
  const record = parseCommandLogLine(raw);

  return record?.stream === 'stderr' ? record.text : undefined;
}

/** The full text a claude or agy log line records as sent to the agent; undefined for every other line. */
export function loggedUserText(raw: string): string | undefined {
  const record = parseJsonObject(raw);
  const message = record === undefined ? undefined : objectField(record, 'message');
  if (record !== undefined && message !== undefined && stringField(record, 'type') === 'user') {
    return nonEmpty(userText(message));
  }
  const line = parseAgyLine(raw);

  return line.kind === 'step' && line.step.type === 'user_input' ? nonEmpty(line.step.textDelta) : undefined;
}
