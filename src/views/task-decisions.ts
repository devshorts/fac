import type { DecisionEntry } from '../tasks/decision-log.js';

import { formatAnswers, sourceLabel } from './decision-text.js';
import { firstLine } from './first-line.js';

const DECISION_LINE = /^\s*[-*]\s+(.+\([^)]+\))\s*$/;

/**
 * The Overview card: the log's gate answers, replies and approvals, oldest first, then the `- <decision> (<who>)`
 * lines of decisions.md.
 */
export function buildDecisions(log: readonly DecisionEntry[], decisionsLines: readonly string[]): string[] {
  const fromLog = log.flatMap(entry => {
    switch (entry.kind) {
      case 'approve':
        return [`Approved ${entry.stage} (${sourceLabel(entry.source)})`];
      case 'reply':
        return [`Replied at ${entry.stage} (${sourceLabel(entry.source)}): ${firstLine(entry.text)}`];
      case 'answer':
        return [`Answered ${entry.stage} (${sourceLabel(entry.source)}): ${formatAnswers(entry.answers)}`];
      case 'cancel':
      case 'pause':
      case 'resume':
      case 'stop':
        return [];
    }
  });

  const recorded = decisionsLines.flatMap(line => {
    const match = DECISION_LINE.exec(line);

    return match?.[1] === undefined ? [] : [match[1]];
  });

  return [...fromLog, ...recorded];
}
