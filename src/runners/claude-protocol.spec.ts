import { describe, expect, it } from 'vitest';
import { buildClaudeArgs, parseClaudeLine, TASK_FILES_TOOLS, type ClaudeArgsInput } from './claude-protocol.js';
import { readFixture } from './testing/run-request-factory.js';

const STREAM = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'];

function input(overrides: Partial<ClaudeArgsInput> = {}): ClaudeArgsInput {
  return {
    systemPrompt: 'Be brief.',
    permissions: 'task-files',
    claudeFullMode: 'auto',
    allowedTools: [],
    addDirs: [],
    ...overrides,
  };
}

describe('buildClaudeArgs', () => {
  it('starts a new task-files session with read-only git tools plus persona tools', () => {
    const args = buildClaudeArgs(input({ allowedTools: ['Bash(pnpm test:*)'] }), { kind: 'new', id: 'sid-1' });

    expect(args).toEqual([
      ...STREAM,
      '--session-id',
      'sid-1',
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
      { kind: 'resume', id: 'sid-2' },
    );

    expect(args).toEqual([
      ...STREAM,
      '--resume',
      'sid-2',
      '--permission-mode',
      'bypassPermissions',
      '--append-system-prompt',
      'Be brief.',
      '--model',
      'opus',
      '--add-dir',
      '/a',
      '--add-dir',
      '/b',
    ]);
    expect(args).not.toContain('--session-id');
  });

  it('passes persona tools for full permissions and drops an empty system prompt', () => {
    const args = buildClaudeArgs(input({ permissions: 'full', allowedTools: ['WebFetch'], systemPrompt: '' }), {
      kind: 'new',
      id: 'sid-3',
    });

    expect(args.slice(STREAM.length)).toEqual([
      '--session-id',
      'sid-3',
      '--permission-mode',
      'auto',
      '--allowedTools',
      'WebFetch',
    ]);
  });

  it('resumes a task-files session without a session id flag', () => {
    const args = buildClaudeArgs(input(), { kind: 'resume', id: 'sid-4' });

    expect(args.slice(STREAM.length, STREAM.length + 4)).toEqual(['--resume', 'sid-4', '--permission-mode', 'dontAsk']);
    expect(args).not.toContain('--session-id');
  });
});

describe('parseClaudeLine', () => {
  it('reads the session id from init and the final text from the result of a recorded turn', () => {
    const parsed = readFixture('claude-turn.ndjson').map(parseClaudeLine);

    expect(parsed[0]).toEqual({ kind: 'init', sessionId: '0b9e7c1a-4f7d-4d7e-9b51-2f8f3f0c6a11' });
    expect(parsed.filter((line) => line.kind === 'result')).toEqual([
      {
        kind: 'result',
        text: 'Plan written to plan.md.\n\nNEEDS_HUMAN: NO',
        isError: false,
        sessionId: '0b9e7c1a-4f7d-4d7e-9b51-2f8f3f0c6a11',
      },
    ]);
  });

  it('treats non-JSON output as other', () => {
    expect(parseClaudeLine('not json')).toEqual({ kind: 'other', sessionId: undefined });
  });
});
