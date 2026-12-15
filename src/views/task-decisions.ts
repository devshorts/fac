import type { InboxEvent } from '../tasks/task-state.js';
import { firstLine } from './first-line.js';

const DECISION_LINE = /^\s*[-*]\s+(.+\([^)]+\))\s*$/;

/** Approvals and gate replies from the inbox, oldest first, then the `- <decision> (<who>)` lines of decisions.md. */
export function buildDecisions(events: readonly InboxEvent[], decisionsLines: readonly string[]): string[] {
  const fromInbox = events.flatMap((event) => {
    if (event.type === 'approve') return [`Approved ${event.stage} (you)`];
    if (event.type === 'reply') return [`Replied at ${event.stage}: ${firstLine(event.text)} (you)`];
    return [];
  });
  const recorded = decisionsLines.flatMap((line) => {
    const match = DECISION_LINE.exec(line);
    return match?.[1] === undefined ? [] : [match[1]];
  });
  return [...fromInbox, ...recorded];
}
