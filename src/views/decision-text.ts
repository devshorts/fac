import type { DecisionEntry } from '../tasks/decision-log.js';
import type { AnsweredQuestion, HoldSource } from '../tasks/task-state.js';

import { onOneLine } from '../config/parsing/one-line.js';
import { firstLine } from './first-line.js';

const ABSENT = '-';

type DecisionCells = readonly [when: string, task: string, stage: string, action: string, who: string, detail: string];

/** Generic over the tuple: TypeScript maps a tuple to a tuple only through a type parameter. */
type SameLength<Cells extends readonly unknown[], Value> = { readonly [Column in keyof Cells]: Value };

/** One `Value` for each decisionCells column, in the same order. */
export type PerDecisionCell<Value> = SameLength<DecisionCells, Value>;

const SOURCE_LABELS: Record<HoldSource, string> = {
  tui: 'TUI',
  skill: 'Claude session',
  cli: 'CLI',
  queue: 'queue',
};

export function sourceLabel(source: HoldSource | undefined): string {
  return source === undefined ? 'unknown' : SOURCE_LABELS[source];
}

/** "<question> -> <choices joined ', '>" per question, joined '; ', on one line. */
export function formatAnswers(answers: readonly AnsweredQuestion[]): string {
  const picks = answers.map(answered => `${answered.question} -> ${answered.choices.join(', ')}`);

  return onOneLine(picks.join('; ').trim());
}

/** The table cells of an entry: when (UTC, to the minute), task, stage, action, who, detail; '-' when absent. */
export function decisionCells(entry: DecisionEntry): DecisionCells {
  const when = entry.at.slice(0, 16).replace('T', ' ');

  return [when, entry.taskId, stageCell(entry), entry.kind, whoCell(entry), detailCell(entry)];
}

/** decisionCells without the task, absent cells left out, joined by two spaces. */
export function decisionLine(entry: DecisionEntry): string {
  const [when, , ...rest] = decisionCells(entry);

  return [when, ...rest.filter(cell => cell !== ABSENT)].join('  ');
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
    case 'split':
      return `into ${entry.tasks.join(', ')}`;
    case 'approve':
    case 'stop':
      return ABSENT;
    case 'pause':
    case 'cancel':
    case 'done':
      return entry.reason === undefined ? ABSENT : onOneLine(entry.reason.trim());
    case 'resume':
      return entry.from === undefined ? ABSENT : `from ${entry.from}`;
  }
}
