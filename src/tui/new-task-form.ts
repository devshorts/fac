import type { NewTaskInput, NewTaskResult } from '../engine/engine-contracts.js';
import type { KeyBindingSet } from './key-binding-set.js';
import type { TextKeyScope } from './key-bindings.js';

import { untilStopMessage } from '../views/brainstorm-text.js';

/** The open new-task form: one text input, saved as the brief. */
export interface NewTaskForm {
  /** The text the input opens with. */
  readonly initialText?: string;
  readonly error?: string;
  /** The task starts with brainstorm mode on. */
  readonly brainstorm?: true;
}

export const EMPTY_BRIEF_ERROR = 'Type what the task should do first.';

const FORM_SCOPE: TextKeyScope = 'new-task-text';
const FORM_PROMPT = 'New task: type what it should do';
const BRAINSTORM_FORM_PROMPT = 'New task, brainstorm first: type what it should do';

type BrainstormFlag = Pick<NewTaskForm, 'brainstorm'>;

function brainstormFlag(on: boolean): BrainstormFlag {
  return on ? { brainstorm: true } : {};
}

export function openForm(initialText?: string): NewTaskForm {
  return initialText === undefined ? {} : { initialText };
}

/** The form after a send of blank text; the flag stays. */
export function blankForm(form: BrainstormFlag): NewTaskForm {
  return { error: EMPTY_BRIEF_ERROR, ...brainstormFlag(form.brainstorm === true) };
}

/** The form after `newTask` threw; the flag stays so a retry sends the same input. */
export function failedForm(form: BrainstormFlag, error: string): NewTaskForm {
  return { error, ...brainstormFlag(form.brainstorm === true) };
}

export function toggleBrainstorm(form: NewTaskForm): NewTaskForm {
  const { initialText } = form;

  return { ...(initialText === undefined ? {} : { initialText }), ...brainstormFlag(form.brainstorm !== true) };
}

/** No title, size or hold: the engine derives the title, intake picks the size, and the task starts when a slot is free. */
export function formInput(text: string, form: BrainstormFlag): NewTaskInput {
  return { brief: text, after: [], ...brainstormFlag(form.brainstorm === true) };
}

/** "  (enter to create, esc to cancel)"; leaves out an action no key runs. */
function formHint(keys: KeyBindingSet): string {
  const submitKey = keys.firstKey('form-submit-text', FORM_SCOPE);
  const cancelKey = keys.firstKey('form-cancel', FORM_SCOPE);

  const parts = [
    ...(submitKey === undefined ? [] : [`${submitKey} to create`]),
    ...(cancelKey === undefined ? [] : [`${cancelKey} to cancel`]),
  ];

  return parts.length === 0 ? '' : `  (${parts.join(', ')})`;
}

/** The status row under the form: the error in red, else the prompt and its keys. */
export function formStatus(form: NewTaskForm, keys: KeyBindingSet): { text: string; error: boolean } {
  if (form.error !== undefined) {
    return { text: form.error, error: true };
  }

  const prompt = form.brainstorm === true ? BRAINSTORM_FORM_PROMPT : FORM_PROMPT;

  return { text: `${prompt}${formHint(keys)}`, error: false };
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

  const created = `Created ${result.task.id}${sized}; ${startOutcome(input, result, startKey)}.`;

  return input.brainstorm === true ? `${created} ${untilStopMessage(result.task.id)}` : created;
}
