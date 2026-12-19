import type { RunChat } from './chat-model.js';

export interface ToolTimingRow {
  readonly runId: string;
  /** RunRecord.stage */
  readonly stage: string;
  /** AgentChatItem text, e.g. "Bash pnpm test". */
  readonly summary: string;
  /** ms; undefined while running or for unstamped logs. */
  readonly durationMs: number | undefined;
}

/** Tool items of every run, longest first; rows without a duration last; ties keep log order (stable sort). */
export function toolTimingRows(runChats: readonly RunChat[]): ToolTimingRow[] {
  const rows = runChats.flatMap(({ run, items }) =>
    items
      .filter(item => item.kind === 'tool')
      .map(item => ({ runId: run.runId, stage: run.stage, summary: item.text, durationMs: item.durationMs }))
  );

  return rows.toSorted((a, b) => (b.durationMs ?? -1) - (a.durationMs ?? -1));
}

/** Rows whose summary contains `search` (trimmed), case-insensitive; every row for ''. */
export function filterToolTimingRows(rows: readonly ToolTimingRow[], search: string): ToolTimingRow[] {
  const needle = search.trim().toLowerCase();

  return rows.filter(row => row.summary.toLowerCase().includes(needle));
}
