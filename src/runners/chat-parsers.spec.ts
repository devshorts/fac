import { describe, expect, it } from 'vitest';

import type { ChatLogParser } from './runner.js';

import { AgyChatParser, ClaudeChatParser } from './chat-parsers.js';
import { readFixture } from './testing/run-request-factory.js';

function parse(parser: ChatLogParser, lines: readonly string[]) {
  lines.forEach(line => {
    parser.add(line);
  });

  return parser.items();
}

function claudeAssistant(atMs: number, content: readonly object[]): string {
  return JSON.stringify({ fac_ts: atMs, type: 'assistant', message: { content } });
}

function claudeResult(id: string, atMs: number): string {
  return JSON.stringify({
    fac_ts: atMs,
    type: 'user',
    message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] },
  });
}

describe('ClaudeChatParser', () => {
  it('keeps assistant text and tool calls in order and drops thinking, tool output and results', () => {
    expect(parse(new ClaudeChatParser(), readFixture('claude-turn.ndjson'))).toEqual([
      { kind: 'text', text: "I'll read the brief and the existing code.\nThen I will write the plan." },
      { kind: 'tool', text: 'Read /repo/.factory/tasks/T-001/brief.md' },
      { kind: 'tool', text: 'Bash git log --oneline -5' },
      { kind: 'tool', text: 'Write /repo/.factory/tasks/T-001/plan.md' },
      { kind: 'text', text: 'Plan written to plan.md.\n\nNEEDS_HUMAN: NO' },
    ]);
  });

  it('shows the completion event in the task chat without the output path', () => {
    const event = JSON.stringify({
      type: 'system',
      subtype: 'task_notification',
      task_id: 'b123',
      status: 'completed',
      summary: 'Tests passed',
      output_file: '/tmp/tests',
    });

    expect(parse(new ClaudeChatParser(), [event])).toEqual([
      { kind: 'tool', text: 'task b123 (completed): Tests passed' },
    ]);
  });

  it('ignores lines that are not JSON', () => {
    expect(parse(new ClaudeChatParser(), ['not json', ''])).toEqual([]);
  });

  it('claude tool item carries the paired duration', () => {
    expect(parse(new ClaudeChatParser(), readFixture('claude-timed.ndjson'))).toEqual([
      { kind: 'tool', text: 'Grep TODO' },
      { kind: 'text', text: 'Running the tests.' },
      { kind: 'tool', text: 'Bash pnpm test', durationMs: 2400 },
      { kind: 'tool', text: 'Read src/app.ts' },
    ]);
  });

  it('an item gains its duration once the result line is added later', () => {
    const lines = readFixture('claude-timed.ndjson');
    const parser = new ClaudeChatParser();
    const before = parse(parser, lines.slice(0, 5));

    const after = parse(parser, lines.slice(5));

    expect(before.find(item => item.text === 'Bash pnpm test')?.durationMs).toBeUndefined();
    expect(after.find(item => item.text === 'Bash pnpm test')?.durationMs).toBe(2400);
  });

  it('gives each tool_use of a mixed assistant line its own duration', () => {
    const line = claudeAssistant(1000, [
      { type: 'text', text: 'First a listing.' },
      { type: 'tool_use', id: 'toolu_a', name: 'Bash', input: { command: 'ls' } },
      { type: 'text', text: 'Then a read.' },
      { type: 'tool_use', id: 'toolu_b', name: 'Read', input: { file_path: 'src/app.ts' } },
    ]);

    const items = parse(new ClaudeChatParser(), [line, claudeResult('toolu_b', 1500), claudeResult('toolu_a', 3000)]);

    expect(items).toEqual([
      { kind: 'text', text: 'First a listing.' },
      { kind: 'tool', text: 'Bash ls', durationMs: 2000 },
      { kind: 'text', text: 'Then a read.' },
      { kind: 'tool', text: 'Read src/app.ts', durationMs: 500 },
    ]);
  });

  it('leaves a tool_use without an id untimed and keeps the next call paired', () => {
    const line = claudeAssistant(1000, [
      { type: 'tool_use', name: 'Bash', input: { command: 'ls' } },
      { type: 'tool_use', id: 'toolu_b', name: 'Read', input: { file_path: 'src/app.ts' } },
    ]);

    const items = parse(new ClaudeChatParser(), [line, claudeResult('toolu_b', 1700)]);

    expect(items).toEqual([
      { kind: 'tool', text: 'Bash ls' },
      { kind: 'tool', text: 'Read src/app.ts', durationMs: 700 },
    ]);
  });
});

describe('AgyChatParser', () => {
  it('joins the deltas of each response step and lists each tool once', () => {
    expect(parse(new AgyChatParser(), readFixture('agy-turn.ndjson'))).toEqual([
      { kind: 'text', text: 'Reading the plan now.' },
      { kind: 'tool', text: 'view_file' },
      { kind: 'text', text: '## Findings\n\n1. High: the plan skips migrations.\n\nVERDICT: FAIL' },
    ]);
  });

  it('agy tool item carries the duration', () => {
    expect(parse(new AgyChatParser(), readFixture('agy-timed.ndjson'))).toEqual([
      { kind: 'tool', text: 'view_file', durationMs: 2400 },
      { kind: 'tool', text: 'run_command', durationMs: 350 },
      { kind: 'tool', text: 'grep_search' },
      { kind: 'tool', text: 'list_dir' },
    ]);
  });

  it('keeps each turn separate when step indexes restart', () => {
    const turn = readFixture('agy-turn.ndjson').slice(0, 4);

    expect(parse(new AgyChatParser(), [...turn, ...turn])).toEqual([
      { kind: 'text', text: 'Reading the plan now.' },
      { kind: 'text', text: 'Reading the plan now.' },
    ]);
  });
});
