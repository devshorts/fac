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
});

describe('AgyChatParser', () => {
  it('joins the deltas of each response step and lists each tool once', () => {
    expect(parse(new AgyChatParser(), readFixture('agy-turn.ndjson'))).toEqual([
      { kind: 'text', text: 'Reading the plan now.' },
      { kind: 'tool', text: 'view_file' },
      { kind: 'text', text: '## Findings\n\n1. High: the plan skips migrations.\n\nVERDICT: FAIL' },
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
