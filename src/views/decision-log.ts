import type { AnsweredQuestion, GateSource, HoldSource, InboxEvent } from '../tasks/task-state.js';
import { firstLine } from './first-line.js';

/** One decision about a task, read from its inbox; `at` is the event's ISO-8601 UTC time. */
export type DecisionEntry = { taskId: string; at: string } & (
  | { kind: 'answer'; stage: string; source: GateSource | undefined; answers: AnsweredQuestion[]; text: string }
  | { kind: 'reply'; stage: string; source: GateSource | undefined; text: string }
  | { kind: 'approve'; stage: string; source: GateSource | undefined }
  | { kind: 'pause'; source: HoldSource | undefined; reason: string | undefined }
  | { kind: 'stop' }
  | { kind: 'resume'; from: string | undefined }
);

const ABSENT = '-';

const SOURCE_LABELS: Record<HoldSource, string> = {
  tui: 'TUI',
  skill: 'Claude session',
  cli: 'CLI',
  queue: 'queue',
};

/** Pure. A reply with `answers` becomes kind 'answer'; messages are skipped. Append order is time order. */
export function buildDecisionLog(taskId: string, events: readonly InboxEvent[]): DecisionEntry[] {
  return events.flatMap((event): DecisionEntry[] => {
    const at = event.at;
    switch (event.type) {
      case 'reply':
        if (event.answers !== undefined) {
          return [{ taskId, at, kind: 'answer', stage: event.stage, source: event.source, answers: event.answers, text: event.text }];
        }
        return [{ taskId, at, kind: 'reply', stage: event.stage, source: event.source, text: event.text }];
      case 'approve':
        return [{ taskId, at, kind: 'approve', stage: event.stage, source: event.source }];
      case 'pause':
        return [{ taskId, at, kind: 'pause', source: event.source, reason: event.reason }];
      case 'stop':
        return [{ taskId, at, kind: 'stop' }];
      case 'resume':
        return [{ taskId, at, kind: 'resume', from: event.from }];
      case 'message':
        return [];
    }
  });
}

/**
 * Pure. Reverses each per-task log, concatenates them in the given order (task id order), then stable-sorts newest
 * first, so same-instant entries of one task stay newest first and cross-task ties keep task id order.
 */
export function newestFirst(logs: readonly (readonly DecisionEntry[])[]): DecisionEntry[] {
  const reversed = logs.flatMap((log) => [...log].reverse());
  return reversed.sort((a, b) => b.at.localeCompare(a.at));
}

export function sourceLabel(source: HoldSource | undefined): string {
  return source === undefined ? 'unknown' : SOURCE_LABELS[source];
}

/** "<question> -> <choices joined ', '>" per question, joined '; ', on one line. */
export function formatAnswers(answers: readonly AnsweredQuestion[]): string {
  return onOneLine(answers.map((answered) => `${answered.question} -> ${answered.choices.join(', ')}`).join('; '));
}

function onOneLine(text: string): string {
  return text.trim().replace(/\s*\n\s*/g, ' ');
}

/** The table cells of an entry: when (UTC, to the minute), task, stage, action, who, detail; '-' when absent. */
export function decisionCells(entry: DecisionEntry): string[] {
  const when = entry.at.slice(0, 16).replace('T', ' ');
  return [when, entry.taskId, stageCell(entry), entry.kind, whoCell(entry), detailCell(entry)];
}

function stageCell(entry: DecisionEntry): string {
  return 'stage' in entry ? entry.stage : ABSENT;
}

function whoCell(entry: DecisionEntry): string {
  return 'source' in entry ? sourceLabel(entry.source) : ABSENT;
}

function detailCell(entry: DecisionEntry): string {
  switch (entry.kind) {
    case 'answer':
      return formatAnswers(entry.answers);
    case 'reply':
      return firstLine(entry.text) || ABSENT;
    case 'approve':
    case 'stop':
      return ABSENT;
    case 'pause':
      return entry.reason === undefined ? ABSENT : onOneLine(entry.reason);
    case 'resume':
      return entry.from === undefined ? ABSENT : `from ${entry.from}`;
  }
}
