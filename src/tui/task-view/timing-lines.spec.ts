import { describe, expect, it } from 'vitest';

import type { ToolTimingRow } from '../../views/tool-timing.js';

import { lineText } from '../text/styled-text.js';
import { NO_TOOL_CALLS, NO_TOOL_CALLS_MATCH, timingEmptyText, timingLines } from './timing-lines.js';

const ROWS: ToolTimingRow[] = [
  { runId: 'r2', stage: 'build', summary: 'Bash pnpm test --run src/views', durationMs: 2400 },
  { runId: 'r1', stage: 'plan', summary: 'Read brief.md', durationMs: 75_000 },
  { runId: 'r1', stage: 'plan', summary: 'Bash ls', durationMs: undefined },
];

describe('timingLines', () => {
  it('right-aligns the duration in 7 columns, aligns the stage column and clips the summary', () => {
    const lines = timingLines(ROWS, 30);

    expect(lines.map(lineText)).toEqual([
      '   2.4s  build  Bash pnpm t...',
      '  1m15s  plan   Read brief.md',
      '      -  plan   Bash ls',
    ]);
  });

  it('returns no lines for no rows', () => {
    expect(timingLines([], 30)).toEqual([]);
  });
});

describe('timingEmptyText', () => {
  it('says there are no tool calls, or that none match the search', () => {
    expect(timingEmptyText('')).toBe(NO_TOOL_CALLS);
    expect(timingEmptyText('x')).toBe(NO_TOOL_CALLS_MATCH);
    expect(NO_TOOL_CALLS).toBe('No tool calls yet.');
    expect(NO_TOOL_CALLS_MATCH).toBe('No tool calls match.');
  });
});
