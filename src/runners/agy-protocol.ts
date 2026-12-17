import path from 'node:path';

import type { JsonObject } from '../json/json-object.js';
import type { RunTokens } from '../tasks/task-state.js';
import type { RunRequest } from './runner.js';

import { NO_TOOLS_RUNNER_RULE } from '../config/schema.js';
import { FactoryError } from '../engine/errors.js';
import { findOnPath } from '../process/executable-lookup.js';
import { numberField, objectField, parseJsonObject, stringField } from './json-line.js';
import { readTokenCounts, type TokenFieldMap } from './token-fields.js';

export interface AgyStep {
  index: number;
  state: string;
  type: string;
  textDelta: string;
  toolName: string | undefined;
}

export type AgyLine =
  | { kind: 'init'; conversationId: string }
  | { kind: 'other' }
  /** `{"event":"result","result":{..., "usage":{...}}}`, once per process. agy reports no cache-creation count and no cost. */
  | { kind: 'result'; tokens: RunTokens }
  | { kind: 'step'; step: AgyStep };

const AGY_TOKEN_FIELDS: TokenFieldMap = [
  ['inputTokens', 'input_tokens'],
  ['outputTokens', 'output_tokens'],
  ['cacheReadTokens', 'cache_read_tokens'],
];

export interface AgyArgsInput {
  message: string;
  request: Pick<RunRequest, 'addDirs' | 'model' | 'permissions'>;
  conversationId: string | undefined;
}

function permissionArgs(permissions: RunRequest['permissions']): string[] {
  if (permissions === 'none') {
    throw new FactoryError(NO_TOOLS_RUNNER_RULE);
  }

  return permissions === 'task-files'
    ? ['--mode', 'auto', '--sandbox']
    : ['--mode', 'auto', '--dangerously-skip-permissions'];
}

export function buildAgyArgs(input: AgyArgsInput): string[] {
  const { message, request, conversationId } = input;
  const model = request.model === undefined ? [] : ['--model', request.model];
  const dirs = request.addDirs.flatMap(dir => ['--add-dir', dir]);
  const conversation = conversationId === undefined ? [] : ['--conversation', conversationId];

  return [
    '-p',
    message,
    '--output-format',
    'stream-json',
    ...model,
    '--disable-slash-commands',
    '--print-timeout',
    '0s',
    ...permissionArgs(request.permissions),
    ...dirs,
    ...conversation,
  ];
}

function parseStep(payload: Record<string, unknown>): AgyStep | undefined {
  const index = numberField(payload, 'step_index');
  if (index === undefined) {
    return undefined;
  }

  return {
    index,
    state: stringField(payload, 'state') ?? '',
    type: stringField(payload, 'step_type') ?? '',
    textDelta: stringField(payload, 'text_delta') ?? '',
    toolName: stringField(payload, 'tool_name'),
  };
}

/** Only the per-process result is read; per-step usage would double-count it. */
function parseAgyTokens(record: JsonObject): RunTokens {
  const usage = objectField(objectField(record, 'result') ?? {}, 'usage');

  return readTokenCounts(usage ?? {}, AGY_TOKEN_FIELDS);
}

export function parseAgyLine(raw: string): AgyLine {
  const record = parseJsonObject(raw);
  if (record === undefined) {
    return { kind: 'other' };
  }
  const event = stringField(record, 'event');
  const conversationId = stringField(record, 'conversation_id');
  if (event === 'init' && conversationId !== undefined) {
    return { kind: 'init', conversationId };
  }
  if (event === 'result') {
    return { kind: 'result', tokens: parseAgyTokens(record) };
  }
  const payload = event === 'step_update' ? objectField(record, 'step_update') : undefined;
  const step = payload === undefined ? undefined : parseStep(payload);

  return step === undefined ? { kind: 'other' } : { kind: 'step', step };
}

/** Turn text is the concatenated deltas of the highest-indexed agent_response step. */
export class AgyTurnText {
  private readonly responses = new Map<number, string>();

  add(step: AgyStep): void {
    if (step.type !== 'agent_response') {
      return;
    }
    this.responses.set(step.index, (this.responses.get(step.index) ?? '') + step.textDelta);
  }

  text(): string {
    const indexes = [...this.responses.keys()];
    if (indexes.length === 0) {
      return '';
    }

    return this.responses.get(Math.max(...indexes)) ?? '';
  }
}

/** First `agy` on PATH, else ~/.local/bin/agy. */
export function resolveAgyPath(options: { pathEnv: string; home: string }): string {
  return findOnPath('agy', options.pathEnv) ?? path.join(options.home, '.local', 'bin', 'agy');
}
