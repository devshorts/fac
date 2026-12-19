import { describe, expect, it } from 'vitest';

import {
  commandLogStderr,
  commandLogText,
  formatAgyLogLine,
  formatClaudeLogLine,
  formatCommandLogLine,
  loggedUserText,
  shortText,
} from './log-format.js';
import { readFixture } from './testing/run-request-factory.js';

function formatAll(lines: string[], format: (raw: string) => string | undefined): string[] {
  return lines.map(format).filter((line): line is string => line !== undefined);
}

describe('formatClaudeLogLine', () => {
  it('shows text, tools and the result of a recorded turn and hides noise', () => {
    expect(formatAll(readFixture('claude-turn.ndjson'), formatClaudeLogLine)).toEqual([
      "I'll read the brief and the existing code.",
      'tool: Read /repo/.factory/tasks/T-001/brief.md',
      'tool: Bash git log --oneline -5',
      'tool: Write /repo/.factory/tasks/T-001/plan.md',
      'Plan written to plan.md.',
      'result: Plan written to plan.md.',
    ]);
  });

  it('shows messages the runner sent as you lines', () => {
    const sent = JSON.stringify({ type: 'user', message: { role: 'user', content: 'use postgres\nplease' } });

    expect(formatClaudeLogLine(sent)).toBe('you: use postgres');
  });

  it.each(['completed', 'failed', 'stopped'])('shows the command notification for status %s', status => {
    const raw = JSON.stringify({
      type: 'system',
      subtype: 'task_notification',
      task_id: 'b123',
      status,
      summary: 'Run tests',
      output_file: '/tmp/task.output',
    });

    expect(formatClaudeLogLine(raw)).toBe(`task b123 (${status}): Run tests`);
  });

  it('marks error results', () => {
    const raw = JSON.stringify({ type: 'result', subtype: 'error_max_turns', is_error: true });

    expect(formatClaudeLogLine(raw)).toBe('result (error): error_max_turns');
  });

  it('renders a fac note verbatim', () => {
    const raw = JSON.stringify({
      type: 'fac_note',
      text: 'claude did not exit after its last result; fac ended it after 60s',
    });

    expect(formatClaudeLogLine(raw)).toBe('claude did not exit after its last result; fac ended it after 60s');
  });
});

describe('formatAgyLogLine', () => {
  it('shows user input, response text and tool starts of a recorded turn', () => {
    expect(formatAll(readFixture('agy-turn.ndjson'), formatAgyLogLine)).toEqual([
      'you: Review plan.md and rank the problems.',
      'Reading the plan',
      'now.',
      'tool: view_file',
      '## Findings',
      'skips migrations.',
      'VERDICT: FAIL',
    ]);
  });

  it('renders a fac note verbatim', () => {
    expect(formatAgyLogLine(JSON.stringify({ type: 'fac_note', text: 'Started a new session' }))).toBe(
      'Started a new session'
    );
  });
});

describe('formatCommandLogLine', () => {
  it('shows stdout text, labels stderr and hides blank lines', () => {
    expect(formatAll(readFixture('command.jsonl'), formatCommandLogLine)).toEqual([
      'Enumerating objects: 5, done.',
      "stderr: remote: Create a pull request for 'factory/T-001-dark-mode'",
      'https://github.com/example/repo/pull/12',
    ]);
  });

  it('prefixes HH:MM:SS on timed lines', () => {
    const at = '2026-12-17T21:09:05.123Z';

    expect(formatCommandLogLine(JSON.stringify({ stream: 'stderr', text: 'x', at }))).toBe('21:09:05 stderr: x');
    expect(formatCommandLogLine(JSON.stringify({ stream: 'stdout', text: 'x', at }))).toBe('21:09:05 x');
  });

  it.each(['nope', 5])('ignores an invalid at %j', at => {
    expect(formatCommandLogLine(JSON.stringify({ stream: 'stderr', text: 'x', at }))).toBe('stderr: x');
  });
});

describe('commandLogText', () => {
  it('returns the whole text of either stream and nothing for unparsable lines', () => {
    expect(commandLogText(JSON.stringify({ stream: 'stderr', text: '  a\nb' }))).toBe('  a\nb');
    expect(commandLogText(JSON.stringify({ stream: 'stdout', text: 'fine' }))).toBe('fine');
    expect(commandLogText('not json')).toBeUndefined();
  });

  it('leaves the time out of the text', () => {
    const line = JSON.stringify({ stream: 'stderr', text: 'rebase conflict: a', at: '2026-12-17T21:09:05.000Z' });

    expect(commandLogText(line)).toBe('rebase conflict: a');
    expect(commandLogStderr(line)).toBe('rebase conflict: a');
  });
});

describe('commandLogStderr', () => {
  it('returns the whole text of a stderr line and nothing for stdout or unparsable lines', () => {
    expect(commandLogStderr(JSON.stringify({ stream: 'stderr', text: 'rebase conflict: a\nb' }))).toBe(
      'rebase conflict: a\nb'
    );

    expect(commandLogStderr(JSON.stringify({ stream: 'stdout', text: 'fine' }))).toBeUndefined();
    expect(commandLogStderr('not json')).toBeUndefined();
  });
});

describe('shortText', () => {
  it('keeps the first non-blank line and truncates to the limit', () => {
    expect(shortText(`\n  ${'a'.repeat(300)}\nsecond`)).toBe(`${'a'.repeat(197)}...`);
  });
});

describe('loggedUserText', () => {
  it('gives the whole message of a claude and an agy log', () => {
    const sent = JSON.stringify({ type: 'user', message: { role: 'user', content: 'use postgres\nplease' } });

    expect(loggedUserText(sent)).toBe('use postgres\nplease');

    expect(formatAll(readFixture('agy-turn.ndjson'), loggedUserText)).toEqual([
      'Review plan.md and rank the problems.',
    ]);
  });

  it('ignores what the agent said and tool results', () => {
    const result = { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: 'ok' }] } };

    expect(loggedUserText(JSON.stringify(result))).toBeUndefined();
    expect(formatAll(readFixture('claude-turn.ndjson'), loggedUserText)).toEqual([]);
  });
});
