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

/** A task and its valid gate. */
export interface GateTarget {
  readonly taskId: string;
  readonly gate: GateQuestions;
}

/** Which task shows which questions. */
export interface GateIdentity {
  readonly taskId: string;
  /** gateKey of the task's valid gate; undefined without one. */
  readonly gateKey: string | undefined;
}

export function gateIdentity({ taskId, gate }: { taskId: string; gate: GateQuestions | undefined }): GateIdentity {
  return { taskId, gateKey: gate === undefined ? undefined : gateKey(gate) };
}

/** Whether `stored` is the task and gate on screen; undefined matches nothing. */
export function sameGate(stored: GateIdentity | undefined, shown: GateIdentity | undefined): boolean {
  return stored !== undefined && stored.taskId === shown?.taskId && stored.gateKey === shown.gateKey;
}

export interface GatePanelState {
  /** undefined only for a gate with no questions. */
  readonly highlight: HighlightedOption | undefined;
}

/** Highlights the first option of the first question. */
export function initialGatePanel(gate: GateQuestions): GatePanelState {
  return { highlight: gate.questions.length === 0 ? undefined : { question: 0, option: 0 } };
}
