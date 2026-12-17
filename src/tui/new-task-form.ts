import type { Key } from 'ink';

import type { TaskSize } from '../config/schema.js';
import type { NewTaskInput, NewTaskResult } from '../engine/engine-contracts.js';
import type { KeyBindingSet } from './key-binding-set.js';
import type { TextKeyScope } from './key-bindings.js';
import type { LineInputCommand } from './line-input.js';

import { clampIndex } from './clamp.js';
import { span, type Span, spansWidth, type StyledLine } from './text/styled-text.js';
import { clipSpans, truncateText } from './text/word-wrap.js';

export const BRIEF_CHOICES = ['line', 'editor', 'none'] as const;
export const SIZE_CHOICES = ['intake', 'small', 'medium', 'large'] as const;
export const START_CHOICES = ['start', 'hold'] as const;

type BriefChoice = (typeof BRIEF_CHOICES)[number];
type SizeChoice = (typeof SIZE_CHOICES)[number];
type StartChoice = (typeof START_CHOICES)[number];

const BRIEF_LABELS: Record<BriefChoice, string> = { line: 'one line', editor: '$EDITOR', none: 'no brief' };

const SIZE_LABELS: Record<SizeChoice, string> = {
  intake: 'let intake decide',
  small: 'small',
  medium: 'medium',
  large: 'large',
};

const START_LABELS: Record<StartChoice, string> = { start: 'start now', hold: 'queue held' };

/** The form's steps in order: title, brief choice (and one-line brief), size, start. Each carries the draft so far. */
export type NewTaskStep =
  | { readonly kind: 'brief-choice'; readonly title: string; readonly cursor: number; readonly error?: string }
  | { readonly kind: 'brief-line'; readonly title: string }
  | { readonly kind: 'size'; readonly title: string; readonly brief: string; readonly cursor: number }
  | {
      readonly kind: 'start';
      readonly title: string;
      readonly brief: string;
      readonly size: TaskSize | undefined;
      readonly cursor: number;
    }
  | { readonly kind: 'title'; readonly initialText?: string; readonly error?: string };

/** Steps the DraftLineInput handles. */
export type TextStep = Extract<NewTaskStep, { kind: 'brief-line' | 'title' }>;
/** Steps that pick one option from a row. */
export type ChoiceStep = Exclude<NewTaskStep, TextStep>;

export type ChoicePick =
  | { readonly kind: 'edit-brief'; readonly title: string }
  | { readonly kind: 'step'; readonly step: NewTaskStep }
  | { readonly kind: 'submit'; readonly input: NewTaskInput };

export const EMPTY_TITLE_ERROR = 'A title is required.';
const EMPTY_EDITOR_BRIEF_ERROR = 'The editor brief was empty: pick again.';

const TEXT_STEP_SCOPE: TextKeyScope = 'new-task-text';
const TITLE_PROMPT = 'New task title:';
const BRIEF_PROMPT = 'Brief:';

/** The form's first step; `initialText` is a title to start from. */
export function titleStep(initialText?: string): TextStep {
  return { kind: 'title', ...(initialText === undefined ? {} : { initialText }) };
}

/** What DraftLineInput shows around the typed text. */
export interface TextStepRow {
  readonly prompt: string;
  readonly hint: string;
  readonly error?: string;
}

/** "  (enter for next, esc to cancel)"; leaves out an action no key runs. */
function textStepHint(keys: KeyBindingSet): string {
  const submitKey = keys.firstKey('form-submit-text', TEXT_STEP_SCOPE);
  const cancelKey = keys.firstKey('form-cancel', TEXT_STEP_SCOPE);

  const parts = [
    ...(submitKey === undefined ? [] : [`${submitKey} for next`]),
    ...(cancelKey === undefined ? [] : [`${cancelKey} to cancel`]),
  ];

  return parts.length === 0 ? '' : `  (${parts.join(', ')})`;
}

/** An error replaces the hint: together they leave fewer than ten columns to type in on an 80-column row. */
export function textStepRow(step: TextStep, keys: KeyBindingSet): TextStepRow {
  if (step.kind === 'brief-line') {
    return { prompt: BRIEF_PROMPT, hint: textStepHint(keys) };
  }
  if (step.error === undefined) {
    return { prompt: TITLE_PROMPT, hint: textStepHint(keys) };
  }

  return { prompt: TITLE_PROMPT, hint: '', error: step.error };
}

/** The text a step's input opens with. */
export function openingText(step: NewTaskStep): string {
  return step.kind === 'title' ? (step.initialText ?? '') : '';
}

/** What a key does in a text step; undefined types it. */
export function textStepCommand(keys: KeyBindingSet, input: string, key: Key): LineInputCommand | undefined {
  const action = keys.resolve(input, key, TEXT_STEP_SCOPE);
  if (action === 'form-submit-text') {
    return 'submit';
  }

  return action === 'form-cancel' ? 'cancel' : undefined;
}

export function isTextStep(step: NewTaskStep): step is TextStep {
  return step.kind === 'title' || step.kind === 'brief-line';
}

export function submitText(step: TextStep, text: string): NewTaskStep {
  const trimmed = text.trim();
  if (step.kind === 'brief-line') {
    return { kind: 'size', title: step.title, brief: trimmed, cursor: 0 };
  }
  if (trimmed.length === 0) {
    return { kind: 'title', error: EMPTY_TITLE_ERROR };
  }

  return { kind: 'brief-choice', title: trimmed, cursor: 0 };
}

function choiceCount(step: ChoiceStep): number {
  switch (step.kind) {
    case 'brief-choice':
      return BRIEF_CHOICES.length;
    case 'size':
      return SIZE_CHOICES.length;
    case 'start':
      return START_CHOICES.length;
  }
}

export function moveChoice(step: ChoiceStep, delta: -1 | 1): ChoiceStep {
  return { ...step, cursor: clampIndex(step.cursor + delta, choiceCount(step)) };
}

function choiceAt<T>(choices: readonly [T, ...T[]], cursor: number): T {
  return choices[cursor] ?? choices[0];
}

function pickBrief(step: Extract<ChoiceStep, { kind: 'brief-choice' }>): ChoicePick {
  const choice = choiceAt(BRIEF_CHOICES, step.cursor);
  if (choice === 'line') {
    return { kind: 'step', step: { kind: 'brief-line', title: step.title } };
  }
  if (choice === 'editor') {
    return { kind: 'edit-brief', title: step.title };
  }

  return { kind: 'step', step: { kind: 'size', title: step.title, brief: '', cursor: 0 } };
}

function pickSize(step: Extract<ChoiceStep, { kind: 'size' }>): ChoicePick {
  const choice = choiceAt(SIZE_CHOICES, step.cursor);
  const size = choice === 'intake' ? undefined : choice;

  return { kind: 'step', step: { kind: 'start', title: step.title, brief: step.brief, size, cursor: 0 } };
}

function pickStart(step: Extract<ChoiceStep, { kind: 'start' }>): ChoicePick {
  const held = choiceAt(START_CHOICES, step.cursor) === 'hold';

  const input: NewTaskInput = {
    title: step.title,
    brief: step.brief,
    after: [],
    ...(step.size === undefined ? {} : { size: step.size }),
    ...(held ? { hold: { source: 'tui' as const } } : {}),
  };

  return { kind: 'submit', input };
}

export function pickChoice(step: ChoiceStep): ChoicePick {
  switch (step.kind) {
    case 'brief-choice':
      return pickBrief(step);
    case 'size':
      return pickSize(step);
    case 'start':
      return pickStart(step);
  }
}

/** Back to the brief choice with the cursor on $EDITOR, showing why the editor brief failed. */
export function briefChoiceError(title: string, error: string): NewTaskStep {
  return { kind: 'brief-choice', title, cursor: BRIEF_CHOICES.indexOf('editor'), error };
}

/** The step after the $EDITOR brief: back to the brief choice when the saved text was empty. */
export function stepAfterEditor(title: string, brief: string | undefined): NewTaskStep {
  if (brief === undefined) {
    return briefChoiceError(title, EMPTY_EDITOR_BRIEF_ERROR);
  }

  return { kind: 'size', title, brief, cursor: 0 };
}

function startOutcome(input: NewTaskInput, result: NewTaskResult, startKey: string | undefined): string {
  if (result.started) {
    return 'started';
  }
  if (input.hold !== undefined) {
    return startKey === undefined ? 'held' : `held: press ${startKey} to start it`;
  }

  return 'queued until a slot is free';
}

/** `startKey` starts a held task from the task list; undefined when no key does. */
export function newTaskConfirmation(input: NewTaskInput, result: NewTaskResult, startKey: string | undefined): string {
  const sized = input.size === undefined ? '' : `, size ${input.size}`;

  return `Created ${result.task.id}${sized}; ${startOutcome(input, result, startKey)}.`;
}

function choiceRow(step: ChoiceStep): { prompt: string; labels: readonly string[] } {
  switch (step.kind) {
    case 'brief-choice':
      return { prompt: BRIEF_PROMPT, labels: BRIEF_CHOICES.map(choice => BRIEF_LABELS[choice]) };
    case 'size':
      return { prompt: 'Size:', labels: SIZE_CHOICES.map(choice => SIZE_LABELS[choice]) };
    case 'start':
      return { prompt: 'Start:', labels: START_CHOICES.map(choice => START_LABELS[choice]) };
  }
}

function optionSpans(labels: readonly string[], cursor: number): Span[] {
  return labels.flatMap((label, index) => [
    span('  ', 'dim'),
    index === cursor ? span(`[${label}]`, 'bright', { bold: true }) : span(label, 'dim'),
  ]);
}

/** The error and the space after it, cut to `room` columns; nothing when not even one character fits. */
function errorSpans(step: ChoiceStep, room: number): Span[] {
  if (step.kind !== 'brief-choice' || step.error === undefined || room < 2) {
    return [];
  }

  return [span(`${truncateText(step.error, room - 1)} `, 'red')];
}

/**
 * The choice row: an error in red first, the prompt in cyan, the chosen option bright and bracketed, the rest dim.
 * The error gets only the columns the prompt and the options leave.
 */
export function choiceLine(step: ChoiceStep, width: number): StyledLine {
  const { prompt, labels } = choiceRow(step);
  const options = [span(prompt, 'cyan'), ...optionSpans(labels, step.cursor)];
  const error = errorSpans(step, width - spansWidth(options));

  return { spans: clipSpans([...error, ...options], width) };
}
