import { describe, expect, it } from 'vitest';

import type { ToolCallParser } from './runner.js';

import { objectArrayField, objectField } from './json-line.js';
import { readFixture } from './testing/run-request-factory.js';
import { AgyToolCalls, ClaudeToolCalls } from './tool-call-parsers.js';

function parse(parser: ToolCallParser, lines: readonly string[]) {
  lines.forEach(line => {
    parser.add(line);
  });

  return parser.calls();
}

function claudeToolUse(id: string, atMs: number): string {
  return JSON.stringify({
    fac_ts: atMs,
    type: 'assistant',
    message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'ls' } }] },
  });
}

function claudeToolResult(id: string, atMs: number): string {
  return JSON.stringify({
    fac_ts: atMs,
    type: 'user',
    message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] },
  });
}

describe('ClaudeToolCalls', () => {
  const calls = parse(new ClaudeToolCalls(), readFixture('claude-timed.ndjson'));

  it('pairs a claude tool_use with its tool_result', () => {
    expect(calls).toContainEqual({ line: 3, summary: 'Bash pnpm test', durationMs: 2400 });
  });

  it('leaves a call without a result undefined', () => {
    expect(calls).toContainEqual({ line: 6, summary: 'Read src/app.ts', durationMs: undefined });
  });

  it('leaves unstamped calls undefined', () => {
    expect(calls[0]).toEqual({ line: 1, summary: 'Grep TODO', durationMs: undefined });
  });

  it('lists calls in log order', () => {
    expect(calls.map(call => call.line)).toEqual([1, 3, 6]);
  });

  it('leaves a negative duration undefined', () => {
    const stepped = parse(new ClaudeToolCalls(), [claudeToolUse('toolu_a', 5000), claudeToolResult('toolu_a', 4000)]);

    expect(stepped).toEqual([{ line: 0, summary: 'Bash ls', durationMs: undefined }]);
  });

  it('reports the call index of each tool_use block of a line', () => {
    const parser = new ClaudeToolCalls();

    const twoTools = JSON.stringify({
      type: 'assistant',
      message: {
        content: [
          { type: 'tool_use', id: 'a', name: 'Read' },
          { type: 'text', text: 'and' },
          { type: 'tool_use', id: 'b', name: 'Grep' },
        ],
      },
    });

    const notJson = parser.add('not json');
    const line = parser.add(twoTools);

    expect(notJson.started).toEqual([]);
    expect(line.started).toEqual([0, 1]);
    expect(parser.calls().map(call => call.line)).toEqual([1, 1]);
  });

  it('maps each tool_use block of a line to its call', () => {
    const parser = new ClaudeToolCalls();

    const { record, callIndexes } = parser.add(claudeToolUse('toolu_a', 1000));
    const message = record === undefined ? undefined : objectField(record, 'message');
    const [block] = message === undefined ? [] : objectArrayField(message, 'content');

    expect(block === undefined ? undefined : callIndexes.get(block)).toBe(0);
  });

  it('gives a tool_use without an id a call that stays untimed', () => {
    const parser = new ClaudeToolCalls();

    const noId = JSON.stringify({
      fac_ts: 1000,
      type: 'assistant',
      message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }] },
    });

    const { started } = parser.add(noId);
    parser.add(claudeToolResult('toolu_a', 2000));

    expect(started).toEqual([0]);
    expect(parser.calls()).toEqual([{ line: 0, summary: 'Bash ls', durationMs: undefined }]);
  });
});

describe('AgyToolCalls', () => {
  const calls = parse(new AgyToolCalls(), readFixture('agy-timed.ndjson'));

  it('times an agy tool step from ACTIVE to completion', () => {
    expect(calls[0]).toEqual({ line: 2, summary: 'view_file', durationMs: 2400 });
  });

  it('keeps turns apart', () => {
    expect(calls[1]).toEqual({ line: 6, summary: 'run_command', durationMs: 350 });
  });

  it('a repeated ACTIVE line starts no second call', () => {
    expect(calls.filter(call => call.summary === 'view_file')).toHaveLength(1);
  });

  it('a step first seen as DONE has no call', () => {
    expect(calls.map(call => call.summary)).not.toContain('grep_search');
  });

  it('leaves a running step undefined', () => {
    expect(calls.at(-1)).toEqual({ line: 9, summary: 'list_dir', durationMs: undefined });
  });

  it('reports the call index of the line that starts a call', () => {
    const parser = new AgyToolCalls();
    const [init, input, active, again] = readFixture('agy-timed.ndjson');

    expect([init, input, active, again].map(raw => parser.add(raw ?? '').started)).toEqual([[], [], [0], []]);
  });

  it('keys a step by its turn and step_index', () => {
    const parser = new AgyToolCalls();
    const [init, , active] = readFixture('agy-timed.ndjson');

    const keys = [init, active, init, active].map(raw => parser.add(raw ?? '').stepKey);

    expect(keys.filter(key => key !== undefined)).toHaveLength(2);
    expect(new Set(keys.filter(key => key !== undefined)).size).toBe(2);
  });

  it('a completion line without tool_name ends the call', () => {
    const parser = new AgyToolCalls();

    const step = (state: string, extra: object, atMs: number) =>
      JSON.stringify({
        fac_ts: atMs,
        event: 'step_update',
        step_update: { step_index: 3, state, step_type: 'tool', ...extra },
      });

    parse(parser, [step('ACTIVE', { tool_name: 'view_file' }, 1000), step('DONE', {}, 1500)]);

    expect(parser.calls()).toEqual([{ line: 0, summary: 'view_file', durationMs: 500 }]);
  });
});
