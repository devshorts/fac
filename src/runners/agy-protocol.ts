import fs from 'node:fs';
import path from 'node:path';
import type { RunRequest } from './runner.js';
import { numberField, objectField, parseJsonObject, stringField } from './json-line.js';

export interface AgyStep {
  index: number;
  state: string;
  type: string;
  textDelta: string;
  toolName: string | undefined;
}

export type AgyLine = { kind: 'init'; conversationId: string } | { kind: 'step'; step: AgyStep } | { kind: 'other' };

export interface AgyArgsInput {
  message: string;
  request: Pick<RunRequest, 'model' | 'permissions' | 'addDirs'>;
  conversationId: string | undefined;
}

function permissionArgs(permissions: RunRequest['permissions']): string[] {
  return permissions === 'task-files' ? ['--mode', 'accept-edits', '--sandbox'] : ['--mode', 'auto', '--dangerously-skip-permissions'];
}

export function buildAgyArgs(input: AgyArgsInput): string[] {
  const { message, request, conversationId } = input;
  const model = request.model === undefined ? [] : ['--model', request.model];
  const dirs = request.addDirs.flatMap((dir) => ['--add-dir', dir]);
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
  if (index === undefined) return undefined;
  return {
    index,
    state: stringField(payload, 'state') ?? '',
    type: stringField(payload, 'step_type') ?? '',
    textDelta: stringField(payload, 'text_delta') ?? '',
    toolName: stringField(payload, 'tool_name'),
  };
}

export function parseAgyLine(raw: string): AgyLine {
  const record = parseJsonObject(raw);
  if (record === undefined) return { kind: 'other' };
  const event = stringField(record, 'event');
  const conversationId = stringField(record, 'conversation_id');
  if (event === 'init' && conversationId !== undefined) return { kind: 'init', conversationId };
  const payload = event === 'step_update' ? objectField(record, 'step_update') : undefined;
  const step = payload === undefined ? undefined : parseStep(payload);
  return step === undefined ? { kind: 'other' } : { kind: 'step', step };
}

/** Turn text is the concatenated deltas of the highest-indexed agent_response step. */
export class AgyTurnText {
  private readonly responses = new Map<number, string>();

  add(step: AgyStep): void {
    if (step.type !== 'agent_response') return;
    this.responses.set(step.index, (this.responses.get(step.index) ?? '') + step.textDelta);
  }

  text(): string {
    const indexes = [...this.responses.keys()];
    if (indexes.length === 0) return '';
    return this.responses.get(Math.max(...indexes)) ?? '';
  }
}

function isExecutable(candidate: string): boolean {
  try {
    fs.accessSync(candidate, fs.constants.X_OK);
    return fs.statSync(candidate).isFile();
  } catch {
    return false;
  }
}

/** First `agy` on PATH, else ~/.local/bin/agy. */
export function resolveAgyPath(options: { pathEnv: string; home: string }): string {
  const dirs = options.pathEnv.split(path.delimiter).filter((dir) => dir.length > 0);
  const found = dirs.map((dir) => path.join(dir, 'agy')).find(isExecutable);
  return found ?? path.join(options.home, '.local', 'bin', 'agy');
}
