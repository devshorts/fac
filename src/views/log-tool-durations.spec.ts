import { describe, expect, it } from 'vitest';

import { formatAgyLogLine, formatClaudeLogLine } from '../runners/log-format.js';
import { readFixture } from '../runners/testing/run-request-factory.js';
import { AgyToolCalls, ClaudeToolCalls } from '../runners/tool-call-parsers.js';
import { withToolDurations } from './log-tool-durations.js';

describe('withToolDurations', () => {
  const raws = readFixture('claude-timed.ndjson');
  const lines = withToolDurations({ raws, format: formatClaudeLogLine, parser: new ClaudeToolCalls() });

  it('appends the duration to the line that started a finished call', () => {
    expect(lines[3]).toBe('Running the tests. | tool: Bash pnpm test (2.4s)');
  });

  it('renders a running call and an old-log call as before', () => {
    expect(lines[6]).toBe(formatClaudeLogLine(raws[6] ?? ''));
    expect(lines[1]).toBe(formatClaudeLogLine(raws[1] ?? ''));
  });

  it('indexes by raw position when formatted lines are filtered out', () => {
    expect(lines).toHaveLength(raws.length);
    expect(lines[0]).toBeUndefined();
    expect(lines[4]).toBeUndefined();
  });

  it('lists several finished calls of one line together', () => {
    const twoTools = JSON.stringify({
      fac_ts: 0,
      type: 'assistant',
      message: {
        content: [
          { type: 'tool_use', id: 'a', name: 'Read' },
          { type: 'tool_use', id: 'b', name: 'Grep' },
        ],
      },
    });

    const results = JSON.stringify({
      fac_ts: 350,
      type: 'user',
      message: {
        content: [
          { type: 'tool_result', tool_use_id: 'b' },
          { type: 'tool_result', tool_use_id: 'a' },
        ],
      },
    });

    const [line] = withToolDurations({
      raws: [twoTools, results],
      format: formatClaudeLogLine,
      parser: new ClaudeToolCalls(),
    });

    expect(line).toBe('tool: Read | tool: Grep (350ms, 350ms)');
  });

  it('only the first agy ACTIVE line gets the suffix', () => {
    const agy = readFixture('agy-timed.ndjson');

    const formatted = withToolDurations({ raws: agy, format: formatAgyLogLine, parser: new AgyToolCalls() });

    expect(formatted[2]).toBe('tool: view_file plan.md (2.4s)');
    expect(formatted[3]).toBe('tool: view_file');
    expect(formatted[6]).toBe('tool: run_command pnpm test (350ms)');
    expect(formatted[9]).toBe('tool: list_dir src');
  });

  it('formats lines unchanged without a parser', () => {
    const plain = withToolDurations({ raws, format: formatClaudeLogLine, parser: undefined });

    expect(plain).toEqual(raws.map(formatClaudeLogLine));
  });
});
