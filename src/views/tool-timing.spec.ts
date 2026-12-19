import { describe, expect, it } from 'vitest';

import { agentRun } from '../testing/fake-factory-app.js';
import { filterToolTimingRows, toolTimingRows } from './tool-timing.js';

const PLAN_RUN = agentRun('r1', { stage: 'plan', persona: 'planner', startedAt: '2026-01-01T10:00:00.000Z' });
const BUILD_RUN = agentRun('r2', { stage: 'build', persona: 'builder', startedAt: '2026-01-01T11:00:00.000Z' });

const RUN_CHATS = [
  {
    run: PLAN_RUN,
    items: [
      { kind: 'tool' as const, text: 'Read brief.md', durationMs: 40 },
      { kind: 'text' as const, text: 'Plan written.' },
      { kind: 'tool' as const, text: 'Bash ls' },
      { kind: 'tool' as const, text: 'Grep TODO', durationMs: 900 },
    ],
  },
  {
    run: BUILD_RUN,
    items: [
      { kind: 'tool' as const, text: 'Bash pnpm test', durationMs: 12_000 },
      { kind: 'tool' as const, text: 'Edit app.ts', durationMs: 900 },
      { kind: 'tool' as const, text: 'Bash git status' },
    ],
  },
];

describe('toolTimingRows', () => {
  it('orders tool calls of all runs longest first, undefined last, ties in log order', () => {
    const rows = toolTimingRows(RUN_CHATS);

    expect(rows.map(row => row.summary)).toEqual([
      'Bash pnpm test',
      'Grep TODO',
      'Edit app.ts',
      'Read brief.md',
      'Bash ls',
      'Bash git status',
    ]);

    expect(rows[0]).toEqual({ runId: 'r2', stage: 'build', summary: 'Bash pnpm test', durationMs: 12_000 });
    expect(rows[4]).toEqual({ runId: 'r1', stage: 'plan', summary: 'Bash ls', durationMs: undefined });
  });
});

describe('filterToolTimingRows', () => {
  it('filters case-insensitively on summary', () => {
    const rows = toolTimingRows(RUN_CHATS);

    expect(filterToolTimingRows(rows, ' PNPM ').map(row => row.summary)).toEqual(['Bash pnpm test']);
    expect(filterToolTimingRows(rows, 'build')).toEqual([]);
    expect(filterToolTimingRows(rows, '')).toEqual(rows);
  });
});
