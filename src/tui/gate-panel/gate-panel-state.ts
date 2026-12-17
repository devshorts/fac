import type { TaskState } from '../../tasks/task-state.js';

import { type GateAnswers, type GateQuestion, type GateQuestions, optionBoard } from '../../tasks/gate-questions.js';
import { EMPTY_EDITOR, isEmptyDraft, type LineEditorState } from '../line-editor.js';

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

/** What the person picked and typed for one question. */
export interface QuestionPicks {
  /** Indices into question.options, ascending; at most one unless multiSelect. */
  readonly options: readonly number[];
  /** Own text. Single-select: the answer only while `options` is empty. multiSelect: sent with the options. */
  readonly other: LineEditorState;
}

export interface GatePanelState {
  /** undefined only for a gate with no questions. */
  readonly highlight: HighlightedOption | undefined;
  /** One per question, in file order. */
  readonly picks: readonly QuestionPicks[];
}

/** The gate of the task on screen and the state of its panel. */
export interface ShownGate {
  readonly target: GateTarget;
  readonly state: GatePanelState;
}

/** What has the keys: an option list, the text input of "Other", or 'none' of the panel. */
export type GatePanelFocus = 'none' | 'options' | 'typing';

export interface AnsweredCount {
  readonly answered: number;
  readonly total: number;
}

/** A task's state and the questions it belongs to. */
export interface KeptPanel {
  readonly gateKey: string;
  readonly state: GatePanelState;
}

const NO_PICKS: QuestionPicks = { options: [], other: EMPTY_EDITOR };

/** Highlights the first option of the first question, with nothing picked. */
export function initialGatePanel(gate: GateQuestions): GatePanelState {
  return {
    highlight: gate.questions.length === 0 ? undefined : { question: 0, option: 0 },
    picks: gate.questions.map(() => NO_PICKS),
  };
}

export function highlightsOther(gate: GateQuestions, { highlight }: GatePanelState): boolean {
  return highlight !== undefined && highlight.option === gate.questions[highlight.question]?.options.length;
}

/** The board the highlighted option names; undefined on "Other" and on an option without one. */
export function highlightedBoard(gate: GateQuestions, { highlight }: GatePanelState): string | undefined {
  const option = highlight === undefined ? undefined : gate.questions[highlight.question]?.options[highlight.option];

  return option === undefined ? undefined : optionBoard(option, gate.artifact?.boards ?? []);
}

/** The highlighted question's own text; EMPTY_EDITOR without a highlight. */
export function highlightedOwnText({ highlight, picks }: GatePanelState): LineEditorState {
  return (highlight === undefined ? undefined : picks[highlight.question])?.other ?? EMPTY_EDITOR;
}

/** The state with the highlighted question's picks changed. */
function changeHighlighted(
  gate: GateQuestions,
  state: GatePanelState,
  change: (picks: QuestionPicks, question: GateQuestion) => QuestionPicks
): GatePanelState {
  const at = state.highlight?.question;
  const question = at === undefined ? undefined : gate.questions[at];
  if (question === undefined) {
    return state;
  }

  return { ...state, picks: state.picks.map((picks, index) => (index === at ? change(picks, question) : picks)) };
}

function withOwnText(question: GateQuestion, picks: QuestionPicks, other: LineEditorState): QuestionPicks {
  const replacesPick = !question.multiSelect && !isEmptyDraft(other);

  return { options: replacesPick ? [] : picks.options, other };
}

function withOption(question: GateQuestion, picks: QuestionPicks, option: number): QuestionPicks {
  const rest = picks.options.filter(picked => picked !== option);
  if (rest.length < picks.options.length) {
    return { ...picks, options: rest };
  }
  const options = question.multiSelect ? [...rest, option].toSorted((left, right) => left - right) : [option];

  return { ...picks, options };
}

/** Picks or clears the highlighted option; on "Other", makes its text the answer when there is any. */
export function pickHighlighted(gate: GateQuestions, state: GatePanelState): GatePanelState {
  const option = state.highlight?.option;

  return changeHighlighted(gate, state, (picks, question) =>
    option === undefined || option >= question.options.length
      ? withOwnText(question, picks, picks.other)
      : withOption(question, picks, option)
  );
}

/** Sets the highlighted question's own text. */
export function typeOwnText(gate: GateQuestions, state: GatePanelState, text: LineEditorState): GatePanelState {
  return changeHighlighted(gate, state, (picks, question) => withOwnText(question, picks, text));
}

/** Own text is part of the answer: not blank, and on a single-select question no option is picked. */
export function sendsOwnText(question: GateQuestion, picks: QuestionPicks): boolean {
  return !isEmptyDraft(picks.other) && (question.multiSelect || picks.options.length === 0);
}

export function isAnswered(question: GateQuestion, picks: QuestionPicks): boolean {
  return picks.options.length > 0 || sendsOwnText(question, picks);
}

/** The picks of the question at an index of gate.questions. */
export function picksOf(state: GatePanelState, question: number): QuestionPicks {
  return state.picks[question] ?? NO_PICKS;
}

export function answeredCount(gate: GateQuestions, state: GatePanelState): AnsweredCount {
  const answered = gate.questions.filter((question, index) => isAnswered(question, picksOf(state, index)));

  return { answered: answered.length, total: gate.questions.length };
}

function choicesOf(question: GateQuestion, picks: QuestionPicks): string[] {
  const labels = question.options.filter((_, index) => picks.options.includes(index)).map(option => option.label);

  return sendsOwnText(question, picks) ? [...labels, picks.other.text.trim()] : labels;
}

/** Answered questions only: labels exactly as in gate.json, then trimmed own text; an array when multiSelect. */
export function gateAnswers(gate: GateQuestions, state: GatePanelState): GateAnswers {
  const answers = gate.questions.flatMap((question, index): [string, string | string[]][] => {
    const choices = choicesOf(question, picksOf(state, index));
    const [first] = choices;

    return first === undefined ? [] : [[question.id, question.multiSelect ? choices : first]];
  });

  return { answers: Object.fromEntries(answers) };
}

/**
 * Ids of the tasks whose kept state no longer applies: the task left its gate, or the selected gate asks something
 * else. A task missing from the list, or a gate that cannot be read, keeps its state: either file can be caught half
 * written.
 */
export function lapsedPanels(
  kept: ReadonlyMap<string, KeptPanel>,
  now: {
    readonly tasks: readonly { readonly task: Pick<TaskState, 'id' | 'status'> }[];
    readonly selected: GateTarget | undefined;
  }
): readonly string[] {
  const left = new Set(now.tasks.filter(({ task }) => task.status !== 'awaiting_gate').map(({ task }) => task.id));
  const { selected } = now;

  const replaced = (taskId: string, panel: KeptPanel) =>
    selected?.taskId === taskId && gateKey(selected.gate) !== panel.gateKey;

  return [...kept].filter(([taskId, panel]) => left.has(taskId) || replaced(taskId, panel)).map(([taskId]) => taskId);
}
