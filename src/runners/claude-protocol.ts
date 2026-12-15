import type { RunRequest } from './runner.js';
import { parseJsonObject, stringField } from './json-line.js';

export const TASK_FILES_TOOLS: readonly string[] = [
  'Read',
  'Glob',
  'Grep',
  'Write',
  'Edit',
  'Bash(git diff:*)',
  'Bash(git log:*)',
  'Bash(git show:*)',
  'Bash(git status:*)',
];

export type ClaudeSession = { kind: 'new'; id: string } | { kind: 'resume'; id: string };

export type ClaudeArgsInput = Pick<
  RunRequest,
  'systemPrompt' | 'model' | 'permissions' | 'claudeFullMode' | 'allowedTools' | 'addDirs'
>;

export type ClaudeLine =
  | { kind: 'init'; sessionId: string }
  | { kind: 'result'; text: string; isError: boolean; sessionId: string | undefined }
  | { kind: 'other'; sessionId: string | undefined };

const STREAM_FLAGS = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'];

function sessionArgs(session: ClaudeSession): string[] {
  return session.kind === 'new' ? ['--session-id', session.id] : ['--resume', session.id];
}

function permissionArgs(input: ClaudeArgsInput): string[] {
  if (input.permissions === 'task-files') {
    return ['--permission-mode', 'dontAsk', '--allowedTools', ...TASK_FILES_TOOLS, ...input.allowedTools];
  }
  const allowed = input.allowedTools.length > 0 ? ['--allowedTools', ...input.allowedTools] : [];
  return ['--permission-mode', input.claudeFullMode, ...allowed];
}

function optionalArgs(input: ClaudeArgsInput): string[] {
  const systemPrompt = input.systemPrompt.length > 0 ? ['--append-system-prompt', input.systemPrompt] : [];
  const model = input.model === undefined ? [] : ['--model', input.model];
  const dirs = input.addDirs.flatMap((dir) => ['--add-dir', dir]);
  return [...systemPrompt, ...model, ...dirs];
}

export function buildClaudeArgs(input: ClaudeArgsInput, session: ClaudeSession): string[] {
  return [...STREAM_FLAGS, ...sessionArgs(session), ...permissionArgs(input), ...optionalArgs(input)];
}

export function claudeUserLine(text: string): string {
  return JSON.stringify({ type: 'user', message: { role: 'user', content: text } });
}

export function parseClaudeLine(raw: string): ClaudeLine {
  const record = parseJsonObject(raw);
  if (record === undefined) return { kind: 'other', sessionId: undefined };
  const sessionId = stringField(record, 'session_id');
  const type = stringField(record, 'type');
  if (type === 'system' && stringField(record, 'subtype') === 'init' && sessionId !== undefined) {
    return { kind: 'init', sessionId };
  }
  if (type === 'result') {
    return { kind: 'result', text: stringField(record, 'result') ?? '', isError: record['is_error'] === true, sessionId };
  }
  return { kind: 'other', sessionId };
}
