import { describe, expect, it } from 'vitest';

import { FactoryError } from '../engine/errors.js';
import {
  buildClaudeArgs,
  checkCommandRules,
  type ClaudeArgsInput,
  claudeRunEnv,
  CORE_BUILTIN_TOOLS,
  coreBuiltinTools,
  parseClaudeLine,
  RESUME_TARGET_NOT_FOUND,
  TASK_FILES_TOOLS,
  taskFolderRules,
} from './claude-protocol.js';
import { readFixture } from './testing/run-request-factory.js';

const STREAM = [
  '-p',
  '--input-format',
  'stream-json',
  '--output-format',
  'stream-json',
  '--verbose',
  '--exclude-dynamic-system-prompt-sections',
];

const NAME = ['--name', 'fac T-001 plan (planner)'];

function input(overrides: Partial<ClaudeArgsInput> = {}): ClaudeArgsInput {
  return {
    systemPrompt: 'Be brief.',
    permissions: 'task-files',
    claudeFullMode: 'auto',
    claudeExtensions: true,
    allowedTools: [],
    addDirs: [],
    checkCommand: undefined,
    sessionName: 'fac T-001 plan (planner)',
    ...overrides,
  };
}

describe('buildClaudeArgs', () => {
  it.each([true, false])('blocks Bash sleep commands when claudeExtensions is %s', claudeExtensions => {
    const args = buildClaudeArgs(input({ permissions: 'full', claudeExtensions }), { kind: 'new', id: 'sid' });

    expect(args.filter(arg => arg === '--disallowedTools')).toHaveLength(1);
    expect(args[args.indexOf('--disallowedTools') + 1]).toBe('Bash(sleep:*)');
    expect(args[args.indexOf('--append-system-prompt') + 1]).toContain('completion notification');
  });

  it('starts a new task-files session with read-only git tools plus persona tools', () => {
    const args = buildClaudeArgs(input({ allowedTools: ['Bash(pnpm test:*)'] }), { kind: 'new', id: 'sid-1' });

    expect(args).toEqual([
      ...STREAM,
      '--session-id',
      'sid-1',
      ...NAME,
      '--permission-mode',
      'dontAsk',
      '--allowedTools',
      ...TASK_FILES_TOOLS,
      'Bash(pnpm test:*)',
      '--append-system-prompt',
      'Be brief.',
    ]);
  });

  it('resumes a full session with the workflow mode, model and extra dirs', () => {
    const args = buildClaudeArgs(
      input({ permissions: 'full', claudeFullMode: 'bypassPermissions', model: 'opus', addDirs: ['/a', '/b'] }),
      { kind: 'resume', id: 'sid-2' }
    );

    expect(args).toEqual([
      ...STREAM,
      '--resume',
      'sid-2',
      '--disallowedTools',
      'Bash(sleep:*)',
      ...NAME,
      '--permission-mode',
      'bypassPermissions',
      '--append-system-prompt',
      expect.stringContaining('Be brief.'),
      '--model',
      'opus',
      '--add-dir',
      '/a',
      '--add-dir',
      '/b',
    ]);

    expect(args).not.toContain('--session-id');
  });

  it('passes the effort after the model, and no flag without one', () => {
    const session = { kind: 'new', id: 'sid-5' } as const;

    const args = buildClaudeArgs(input({ model: 'sonnet', effort: 'low' }), session);

    expect(args.slice(args.indexOf('--model'))).toEqual(['--model', 'sonnet', '--effort', 'low']);
    expect(buildClaudeArgs(input({ model: 'sonnet' }), session)).not.toContain('--effort');
  });

  it('passes what the run may spend', () => {
    const args = buildClaudeArgs(input({ maxCostUsd: 2.5 }), { kind: 'resume', id: 'sid-5' });

    expect(args.slice(args.indexOf('--max-budget-usd')).slice(0, 2)).toEqual(['--max-budget-usd', '2.5']);
  });

  it('adds no budget flag without a limit', () => {
    expect(buildClaudeArgs(input(), { kind: 'new', id: 'sid-5' })).not.toContain('--max-budget-usd');
  });

  it('gives full sessions wait instructions even without a persona prompt', () => {
    const args = buildClaudeArgs(input({ permissions: 'full', allowedTools: ['WebFetch'], systemPrompt: '' }), {
      kind: 'new',
      id: 'sid-3',
    });

    expect(args.slice(STREAM.length)).toEqual([
      '--session-id',
      'sid-3',
      '--disallowedTools',
      'Bash(sleep:*)',
      ...NAME,
      '--permission-mode',
      'auto',
      '--allowedTools',
      'WebFetch',
      '--append-system-prompt',
      expect.stringContaining('completion notification'),
    ]);
  });

  it('resumes a task-files session without a session id flag', () => {
    const args = buildClaudeArgs(input(), { kind: 'resume', id: 'sid-4' });

    expect(args.slice(STREAM.length, STREAM.length + 6)).toEqual([
      '--resume',
      'sid-4',
      ...NAME,
      '--permission-mode',
      'dontAsk',
    ]);

    expect(args).not.toContain('--session-id');
  });

  it.each([
    { kind: 'new', id: 'sid-6' },
    { kind: 'resume', id: 'sid-6' },
  ] as const)(
    'starts a $kind session without skills, MCP servers, subagents or extra built-in tools when extensions are off',
    session => {
      const args = buildClaudeArgs(
        input({ claudeExtensions: false, allowedTools: ['WebFetch', 'Bash(pnpm test:*)', 'mcp__docs__read'] }),
        session
      );

      expect(args.slice(STREAM.length + 2, STREAM.length + 8)).toEqual([
        '--disable-slash-commands',
        '--strict-mcp-config',
        '--disallowedTools',
        'Agent',
        '--tools',
        [...CORE_BUILTIN_TOOLS, 'WebFetch'].join(','),
      ]);

      expect(args).not.toContain('--setting-sources');
    }
  );

  it('strips extra built-in tools on full permissions too when extensions are off', () => {
    const args = buildClaudeArgs(input({ permissions: 'full', claudeExtensions: false }), { kind: 'new', id: 'sid-6' });

    expect(args.slice(STREAM.length + 2, STREAM.length + 9)).toEqual([
      '--disable-slash-commands',
      '--strict-mcp-config',
      '--disallowedTools',
      'Bash(sleep:*)',
      'Agent',
      '--tools',
      CORE_BUILTIN_TOOLS.join(','),
    ]);
  });

  it('lets a task-files session write only inside its extra dirs', () => {
    const args = buildClaudeArgs(input({ addDirs: ['/a/task', '/b'], checkCommand: 'make check' }), {
      kind: 'new',
      id: 'sid-8',
    });

    expect(args).not.toContain('Write');
    expect(args).not.toContain('Edit');

    const tools = args.slice(args.indexOf('--allowedTools') + 1, args.indexOf('--append-system-prompt'));
    expect(tools).toEqual([...TASK_FILES_TOOLS, 'Edit(//a/task/**)', 'Edit(//b/**)', 'Bash(make check)']);
  });

  it('gives a full session no folder rules', () => {
    const args = buildClaudeArgs(input({ permissions: 'full', addDirs: ['/a/task'] }), { kind: 'new', id: 'sid-9' });

    expect(args.filter(arg => arg.startsWith('Edit'))).toEqual([]);
  });

  it.each([true, false])(
    'starts a session without any tools or extensions when claudeExtensions is %s',
    claudeExtensions => {
      const args = buildClaudeArgs(input({ permissions: 'none', checkCommand: 'make check', claudeExtensions }), {
        kind: 'new',
        id: 'sid-10',
      });

      expect(args).toEqual([
        ...STREAM,
        '--session-id',
        'sid-10',
        '--disable-slash-commands',
        '--strict-mcp-config',
        '--disallowedTools',
        'Agent',
        ...NAME,
        '--permission-mode',
        'dontAsk',
        '--tools',
        '',
        '--append-system-prompt',
        'Be brief.',
      ]);
    }
  );

  it('appends check rules after the task-files tools and before persona tools', () => {
    const args = buildClaudeArgs(
      input({ checkCommand: 'pnpm check && pnpm build', allowedTools: ['Bash(pnpm test:*)'] }),
      { kind: 'new', id: 'sid-5' }
    );

    expect(args).toEqual([
      ...STREAM,
      '--session-id',
      'sid-5',
      ...NAME,
      '--permission-mode',
      'dontAsk',
      '--allowedTools',
      ...TASK_FILES_TOOLS,
      'Bash(pnpm check)',
      'Bash(pnpm build)',
      'Bash(pnpm test:*)',
      '--append-system-prompt',
      'Be brief.',
    ]);
  });

  it('names new and resumed sessions right after the session args', () => {
    const named = input({ sessionName: 'fac T-011 synthesize (synthesizer)' });

    const started = buildClaudeArgs(named, { kind: 'new', id: 'sid-7' });
    const resumed = buildClaudeArgs(named, { kind: 'resume', id: 'sid-7' });

    expect(started.slice(STREAM.length, STREAM.length + 4)).toEqual([
      '--session-id',
      'sid-7',
      '--name',
      'fac T-011 synthesize (synthesizer)',
    ]);

    expect(resumed.slice(STREAM.length, STREAM.length + 4)).toEqual([
      '--resume',
      'sid-7',
      '--name',
      'fac T-011 synthesize (synthesizer)',
    ]);
  });

  it('ignores the check command under full permissions', () => {
    const session = { kind: 'new', id: 'sid-6' } as const;

    const args = buildClaudeArgs(
      input({ permissions: 'full', checkCommand: 'pnpm check && pnpm build', allowedTools: ['WebFetch'] }),
      session
    );

    expect(args).toEqual(buildClaudeArgs(input({ permissions: 'full', allowedTools: ['WebFetch'] }), session));
    expect(args).not.toContain('Bash(pnpm check)');
  });
});

describe('coreBuiltinTools', () => {
  it('keeps the core coding tools plus extra non-MCP built-in tool names from allowedTools', () => {
    expect(coreBuiltinTools(['Bash(pnpm test:*)', 'WebFetch', 'WebSearch(docs)', 'mcp__x__y', 'WebFetch'])).toEqual([
      ...CORE_BUILTIN_TOOLS,
      'WebFetch',
      'WebSearch',
    ]);
  });
});

describe('claudeRunEnv', () => {
  it('forces 5-minute prompt caching always and disables auto-memory when extensions are off', () => {
    expect(claudeRunEnv({ claudeExtensions: false })).toEqual({
      FORCE_PROMPT_CACHING_5M: '1',
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    });

    expect(claudeRunEnv({ claudeExtensions: true })).toEqual({
      FORCE_PROMPT_CACHING_5M: '1',
    });
  });
});

describe('taskFolderRules', () => {
  it('gives one absolute Edit rule per folder', () => {
    expect(taskFolderRules(['/a/b', '/c'])).toEqual(['Edit(//a/b/**)', 'Edit(//c/**)']);
    expect(taskFolderRules([])).toEqual([]);
  });
});

describe('checkCommandRules', () => {
  it('derives one exact rule per && segment', () => {
    const rules = checkCommandRules('pnpm check && pnpm build');

    expect(rules).toEqual(['Bash(pnpm check)', 'Bash(pnpm build)']);

    for (const rule of rules) {
      expect(rule).not.toContain('*');
      expect(rule).not.toMatch(/^Bash\(\S+\)$/);
    }
  });

  it('trims segments and keeps a single command whole', () => {
    expect(checkCommandRules('  pnpm check  ')).toEqual(['Bash(pnpm check)']);
    expect(checkCommandRules('pnpm check&&pnpm build')).toEqual(['Bash(pnpm check)', 'Bash(pnpm build)']);
  });

  it.each([
    ['pnpm test | tee x', '|'],
    ['a || b', '|'],
    ['a; b', ';'],
    ['a > out', '>'],
    ['a < in', '<'],
    ['echo $(id)', '$'],
    ['echo $HOME', '$'],
    ['echo `id`', '`'],
    ['a\nb', '\n'],
    ['a\tb', '\t'],
    ['a & b', '&'],
    ['pnpm *', '*'],
  ])('rejects %j', (command, char) => {
    expect(() => checkCommandRules(command)).toThrow(FactoryError);
    expect(() => checkCommandRules(command)).toThrow(`vars.check contains ${JSON.stringify(char)};`);
  });

  it.each(['a && ', '&& a', ''])('rejects the empty command in %j', command => {
    expect(() => checkCommandRules(command)).toThrow(FactoryError);
    expect(() => checkCommandRules(command)).toThrow(/^vars\.check (has an empty command next to &&|is empty)$/);
  });
});

describe('parseClaudeLine', () => {
  it('reads the session id from init and the final text from the result of a recorded turn', () => {
    const parsed = readFixture('claude-turn.ndjson').map(parseClaudeLine);

    expect(parsed[0]).toEqual({ kind: 'init', sessionId: '0b9e7c1a-4f7d-4d7e-9b51-2f8f3f0c6a11' });

    expect(parsed.filter(line => line.kind === 'result')).toEqual([
      {
        kind: 'result',
        text: 'Plan written to plan.md.\n\nNEEDS_HUMAN: NO',
        isError: false,
        sessionId: '0b9e7c1a-4f7d-4d7e-9b51-2f8f3f0c6a11',
        tokens: { inputTokens: 40, outputTokens: 127 },
        sessionCostUsd: 0.4123,
        budgetReached: false,
        dedupKey: '5c2d9a10-0000-4000-8000-000000000012',
      },
    ]);
  });

  it('reads per-result tokens and the cumulative session cost from a recorded two-result stream', () => {
    const results = readFixture('claude-two-results.ndjson')
      .map(parseClaudeLine)
      .filter(line => line.kind === 'result');

    expect(results.map(line => [line.tokens, line.sessionCostUsd])).toEqual([
      [
        { inputTokens: 16, outputTokens: 6258, cacheReadTokens: 413465, cacheCreationTokens: 50889 },
        0.6150289999999999,
      ],
      [{ inputTokens: 22, outputTokens: 7602, cacheReadTokens: 805091, cacheCreationTokens: 18474 }, 1.0759672],
    ]);
  });

  it('leaves out usage fields that are missing, fractional or negative', () => {
    const line = parseClaudeLine(
      JSON.stringify({
        type: 'result',
        result: 'x',
        usage: { input_tokens: 3, output_tokens: 1.5, cache_read_input_tokens: -1 },
        total_cost_usd: -2,
      })
    );

    expect(line).toMatchObject({ kind: 'result', tokens: { inputTokens: 3 }, sessionCostUsd: undefined });
    expect(line.kind === 'result' && Object.keys(line.tokens)).toEqual(['inputTokens']);
  });

  it('reads why a resume failed from the recorded result of a missing session', () => {
    const parsed = readFixture('claude-missing-session.ndjson').map(parseClaudeLine);

    expect(parsed).toMatchObject([{ kind: 'result', isError: true, startupFailureReason: RESUME_TARGET_NOT_FOUND }]);
  });

  it('treats non-JSON output as other', () => {
    expect(parseClaudeLine('not json')).toEqual({ kind: 'other', sessionId: undefined });
  });

  it('recognizes keep_alive lines', () => {
    expect(parseClaudeLine('{"type":"keep_alive"}')).toEqual({ kind: 'keep_alive' });
  });

  it('keys a result without a uuid by its raw line', () => {
    const raw = JSON.stringify({ type: 'result', result: 'x' });

    expect(parseClaudeLine(raw)).toMatchObject({ kind: 'result', dedupKey: raw });
  });
});
