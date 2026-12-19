import type { JsonObject } from '../json/json-object.js';
import type { RunTokens } from '../tasks/task-state.js';
import type { RunRequest } from './runner.js';

import { parseCheckCommand } from '../config/stages/check-command.js';
import { FactoryError } from '../engine/errors.js';
import {
  countField,
  nonNegativeNumberField,
  objectArrayField,
  objectField,
  parseJsonObject,
  stringField,
} from './json-line.js';
import { readTokenCounts, type TokenFieldMap } from './token-fields.js';

export const TASK_FILES_TOOLS: readonly string[] = [
  'Read',
  'Glob',
  'Grep',
  'Bash(git diff:*)',
  'Bash(git log:*)',
  'Bash(git show:*)',
  'Bash(git status:*)',
];

/** Built-in coding tools kept when claudeExtensions is off; strips unused tool schemas from every turn. */
export const CORE_BUILTIN_TOOLS: readonly string[] = ['Read', 'Glob', 'Grep', 'Bash', 'Edit', 'Write'];

export type ClaudeSession = { kind: 'new'; id: string } | { kind: 'resume'; id: string };

export type ClaudeArgsInput = Pick<
  RunRequest,
  | 'addDirs'
  | 'allowedTools'
  | 'checkCommand'
  | 'claudeExtensions'
  | 'claudeFullMode'
  | 'effort'
  | 'maxCostUsd'
  | 'model'
  | 'permissions'
  | 'sessionName'
  | 'systemPrompt'
>;

export type ClaudeLine =
  | { kind: 'init'; sessionId: string }
  | { kind: 'keep_alive' }
  | { kind: 'background-commands'; running: boolean; sessionId: string | undefined }
  | { kind: 'turn-activity'; sessionId: string | undefined }
  | { kind: 'usage-window'; resetMs: number | undefined }
  | { kind: 'other'; sessionId: string | undefined }
  | {
      kind: 'result';
      text: string;
      isError: boolean;
      sessionId: string | undefined;
      /** From `usage`, for this result only. Empty when none present. */
      tokens: RunTokens;
      /** `total_cost_usd`: the session's cumulative cost so far. */
      sessionCostUsd: number | undefined;
      /** Whether claude ended the run because it reached --max-budget-usd. */
      budgetReached: boolean;
      /** `startup_failure_reason`; undefined when the CLI sent none. */
      startupFailureReason: string | undefined;
      /** The event's `uuid`, else the raw line. Equal keys mean the same result event. */
      dedupKey: string;
    };

/** The startup failure reason of a `--resume` whose session claude cannot find. */
export const RESUME_TARGET_NOT_FOUND = 'resume_target_not_found';

const STREAM_FLAGS = [
  '-p',
  '--input-format',
  'stream-json',
  '--output-format',
  'stream-json',
  '--verbose',
  '--exclude-dynamic-system-prompt-sections',
];

/** Settings, hooks and CLAUDE.md files still load: they hold the rules the agent must follow. */
const NO_EXTENSIONS_FLAGS = ['--disable-slash-commands', '--strict-mcp-config'];

export const COMMAND_WAIT = 'WAITING_FOR_COMMANDS';

const COMMAND_INSTRUCTIONS =
  'Run commands in the foreground unless you have independent work. Never sleep or poll for completion. ' +
  'If only finite background commands remain, reply with exactly ' +
  COMMAND_WAIT +
  '. Resume on each completion notification, check its status and read the output before continuing.';

/** Bare built-in tool name from an allowedTools rule, e.g. "Bash(pnpm test:*)" -> "Bash"; undefined for MCP rules. */
function builtinToolName(rule: string): string | undefined {
  const name = rule.split('(', 1)[0]?.trim();
  if (name === undefined || name === '' || name.startsWith('mcp__')) {
    return undefined;
  }

  return name;
}

/** Core coding tools plus any additional built-in tools named in a persona's allowedTools, deduped in order. */
export function coreBuiltinTools(allowedTools: readonly string[]): string[] {
  const extra = allowedTools.flatMap(rule => {
    const name = builtinToolName(rule);

    return name === undefined ? [] : [name];
  });

  return [...new Set([...CORE_BUILTIN_TOOLS, ...extra])];
}

/**
 * Environment overrides for every claude run:
 * - FORCE_PROMPT_CACHING_5M=1 uses 5-minute ephemeral cache writes (1.25x) instead of 1-hour writes (2x).
 * - CLAUDE_CODE_DISABLE_AUTO_MEMORY=1 skips user auto-memory paths when extensions are off.
 */
export function claudeRunEnv({ claudeExtensions }: Pick<RunRequest, 'claudeExtensions'>): Record<string, string> {
  return {
    FORCE_PROMPT_CACHING_5M: '1',
    ...(claudeExtensions ? {} : { CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' }),
  };
}

function sessionArgs(session: ClaudeSession): string[] {
  return session.kind === 'new' ? ['--session-id', session.id] : ['--resume', session.id];
}

/**
 * Claude allow rules that let a task-files persona run the workflow's check command and nothing beyond it.
 * Rule: split the command on `&&` and emit one exact-match rule `Bash(<segment>)` per trimmed segment, e.g.
 * "pnpm check && pnpm build" -> ["Bash(pnpm check)", "Bash(pnpm build)"]. A claude rule without `*` matches
 * one exact command, and claude allows a compound command only when every subcommand matches a rule, so the
 * persona may run each segment alone or the whole && chain, but not with extra arguments and not any other
 * program. Never emits a prefix (`:*`) or wildcard rule. Throws FactoryError naming vars.check when
 * parseCheckCommand rejects the command.
 */
export function checkCommandRules(command: string): string[] {
  const parsed = parseCheckCommand(command);
  if (!parsed.ok) {
    throw new FactoryError(`vars.check ${parsed.reason}`);
  }

  return parsed.segments.map(segment => `Bash(${segment})`);
}

/** "/a/b" -> "Edit(//a/b/**)". Claude applies Edit rules to Write too. addDirs are absolute. */
export function taskFolderRules(addDirs: readonly string[]): string[] {
  return addDirs.map(dir => `Edit(/${dir}/**)`);
}

function permissionArgs(input: ClaudeArgsInput): string[] {
  if (input.permissions === 'none') {
    return ['--permission-mode', 'dontAsk', '--tools', ''];
  }
  if (input.permissions === 'task-files') {
    const checkRules = input.checkCommand === undefined ? [] : checkCommandRules(input.checkCommand);

    return [
      '--permission-mode',
      'dontAsk',
      '--allowedTools',
      ...TASK_FILES_TOOLS,
      ...taskFolderRules(input.addDirs),
      ...checkRules,
      ...input.allowedTools,
    ];
  }
  const allowed = input.allowedTools.length > 0 ? ['--allowedTools', ...input.allowedTools] : [];

  return ['--permission-mode', input.claudeFullMode, ...allowed];
}

/** An MCP server or subagent would give a session without tools some after all. */
function extensionArgs({ allowedTools, claudeExtensions, permissions }: ClaudeArgsInput): string[] {
  if (permissions === 'none') {
    return [...NO_EXTENSIONS_FLAGS, '--disallowedTools', 'Agent'];
  }
  const blocked = [...(permissions === 'full' ? ['Bash(sleep:*)'] : []), ...(claudeExtensions ? [] : ['Agent'])];

  return [
    ...(claudeExtensions ? [] : NO_EXTENSIONS_FLAGS),
    ...(blocked.length === 0 ? [] : ['--disallowedTools', ...blocked]),
    ...(claudeExtensions ? [] : ['--tools', coreBuiltinTools(allowedTools).join(',')]),
  ];
}

function optionalArgs(input: ClaudeArgsInput): string[] {
  const prompt = [input.systemPrompt, input.permissions === 'full' ? COMMAND_INSTRUCTIONS : '']
    .filter(Boolean)
    .join('\n\n');

  const systemPrompt = prompt.length > 0 ? ['--append-system-prompt', prompt] : [];
  const model = input.model === undefined ? [] : ['--model', input.model];
  const effort = input.effort === undefined ? [] : ['--effort', input.effort];
  const budget = input.maxCostUsd === undefined ? [] : ['--max-budget-usd', String(input.maxCostUsd)];
  const dirs = input.addDirs.flatMap(dir => ['--add-dir', dir]);

  return [...systemPrompt, ...model, ...effort, ...budget, ...dirs];
}

export function buildClaudeArgs(input: ClaudeArgsInput, session: ClaudeSession): string[] {
  return [
    ...STREAM_FLAGS,
    ...sessionArgs(session),
    ...extensionArgs(input),
    '--name',
    input.sessionName,
    ...permissionArgs(input),
    ...optionalArgs(input),
  ];
}

export function claudeUserLine(text: string): string {
  return JSON.stringify({ type: 'user', message: { role: 'user', content: text } });
}

const CLAUDE_TOKEN_FIELDS: TokenFieldMap = [
  ['inputTokens', 'input_tokens'],
  ['outputTokens', 'output_tokens'],
  ['cacheReadTokens', 'cache_read_input_tokens'],
  ['cacheCreationTokens', 'cache_creation_input_tokens'],
];

function parseClaudeTokens(record: JsonObject): RunTokens {
  return readTokenCounts(objectField(record, 'usage') ?? {}, CLAUDE_TOKEN_FIELDS);
}

export function parseClaudeLine(raw: string): ClaudeLine {
  const record = parseJsonObject(raw);
  if (record === undefined) {
    return { kind: 'other', sessionId: undefined };
  }
  const sessionId = stringField(record, 'session_id');
  const type = stringField(record, 'type');
  if (type === 'system' && stringField(record, 'subtype') === 'init' && sessionId !== undefined) {
    return { kind: 'init', sessionId };
  }
  if (type === 'system' && stringField(record, 'subtype') === 'background_tasks_changed') {
    const running = objectArrayField(record, 'tasks').some(task => stringField(task, 'task_type') === 'local_bash');

    return { kind: 'background-commands', running, sessionId };
  }
  if (type === 'assistant' || (type === 'system' && stringField(record, 'subtype') === 'task_notification')) {
    return { kind: 'turn-activity', sessionId };
  }
  if (type === 'rate_limit_event') {
    const info = objectField(record, 'rate_limit_info');
    if (info !== undefined) {
      const seconds = countField(info, 'resetsAt');
      const rejected = stringField(info, 'status') === 'rejected';

      return { kind: 'usage-window', resetMs: rejected && seconds !== undefined ? seconds * 1000 : undefined };
    }
  }
  if (type === 'result') {
    return {
      kind: 'result',
      text: stringField(record, 'result') ?? '',
      isError: record.is_error === true,
      sessionId,
      tokens: parseClaudeTokens(record),
      sessionCostUsd: nonNegativeNumberField(record, 'total_cost_usd'),
      budgetReached: stringField(record, 'subtype') === 'error_max_budget_usd',
      startupFailureReason: stringField(record, 'startup_failure_reason'),
      dedupKey: stringField(record, 'uuid') ?? raw,
    };
  }
  if (type === 'keep_alive') {
    return { kind: 'keep_alive' };
  }

  return { kind: 'other', sessionId };
}
