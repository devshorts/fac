import type { DecisionEntry } from '../tasks/decision-log.js';

import { decisionLine, formatAnswers, sourceLabel } from './decision-text.js';
import { firstLine } from './first-line.js';

const DECISION_LINE = /^\s*[-*]\s+(.+\([^)]+\))\s*$/;

/** The text of each `- <decision> (<who>)` line of decisions.md. */
function recordedDecisions(decisionsLines: readonly string[]): string[] {
  return decisionsLines.flatMap(line => {
    const match = DECISION_LINE.exec(line);

    return match?.[1] === undefined ? [] : [match[1]];
  });
}

/** Every log entry as a decisionLine, oldest first, then the decisions.md lines. */
export function decisionLogLines(log: readonly DecisionEntry[], decisionsLines: readonly string[]): string[] {
  return [...log.map(decisionLine), ...recordedDecisions(decisionsLines)];
}

/**
 * The log's gate answers, replies, approvals, splits and early ends, oldest first and without their times, then the
 * decisions.md lines.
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
      case 'done':
        return [`Ended as done (${sourceLabel(entry.source)}): ${firstLine(entry.reason)}`];
      case 'split':
        return [`Split at ${entry.stage} (${sourceLabel(entry.source)}): into ${entry.tasks.join(', ')}`];
      case 'cancel':
      case 'pause':
      case 'resume':
      case 'stop':
        return [];
    }
  });

  return [...fromLog, ...recordedDecisions(decisionsLines)];
}
