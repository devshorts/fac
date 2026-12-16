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

export interface GatePanelState {
  /** undefined only for a gate with no questions. */
  readonly highlight: HighlightedOption | undefined;
}

/** Highlights the first option of the first question. */
export function initialGatePanel(gate: GateQuestions): GatePanelState {
  return { highlight: gate.questions.length === 0 ? undefined : { question: 0, option: 0 } };
}
