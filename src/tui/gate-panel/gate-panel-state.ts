import type { GateQuestions } from '../../tasks/gate-questions.js';

export interface HighlightedOption {
  /** Index into gate.questions. */
  readonly question: number;
  /** Index into question.options; options.length is "Other". */
  readonly option: number;
}

/** JSON of [stage, questions]. The summary and artifact are left out, so publishing boards changes nothing. */
export function gateKey(gate: GateQuestions): string {
  return JSON.stringify([gate.stage, gate.questions]);
}
