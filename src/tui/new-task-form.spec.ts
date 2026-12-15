import { describe, expect, it } from 'vitest';

import type { NewTaskResult } from '../engine/engine-contracts.js';
import type { TaskState } from '../tasks/task-state.js';
import {
  BRIEF_CHOICES,
  briefChoiceError,
  choiceLine,
  EMPTY_TITLE_ERROR,
  moveChoice,
  newTaskConfirmation,
  pickChoice,
  stepAfterEditor,
  submitText,
  textPrompt,
  TITLE_STEP,
  type ChoicePick,
  type ChoiceStep,
  type NewTaskStep,
} from './new-task-form.js';
import { lineText } from './text/styled-text.js';

function choiceStep(step: NewTaskStep): ChoiceStep {
  if (step.kind === 'title' || step.kind === 'brief-line') throw new Error(`Expected a choice step, got ${step.kind}`);
  return step;
}

function nextStep(pick: ChoicePick): NewTaskStep {
  if (pick.kind !== 'step') throw new Error(`Expected a step, got ${pick.kind}`);
  return pick.step;
}

function pickAt(step: ChoiceStep, moves: number): ChoicePick {
  let moved = step;
  for (let index = 0; index < moves; index += 1) moved = moveChoice(moved, 1);
  return pickChoice(moved);
}

const START: ChoiceStep = { kind: 'start', title: 'Add CSV', brief: 'Reports need CSV.', size: undefined, cursor: 0 };

function result(started: boolean): NewTaskResult {
  return { task: { id: 'T-007' } as TaskState, started };
}

describe('submitText', () => {
  it.each(['', '   '])('keeps the title step open with an error for %j', (text) => {
    expect(submitText(TITLE_STEP, text)).toEqual({ kind: 'title', error: EMPTY_TITLE_ERROR });
  });

  it('moves from a title to the brief choice at the first option', () => {
    expect(submitText(TITLE_STEP, '  Add CSV ')).toEqual({ kind: 'brief-choice', title: 'Add CSV', cursor: 0 });
  });

  it('moves from a one-line brief to the size step', () => {
    expect(submitText({ kind: 'brief-line', title: 'Add CSV' }, 'Reports need CSV.')).toEqual({
      kind: 'size',
      title: 'Add CSV',
      brief: 'Reports need CSV.',
      cursor: 0,
    });
  });
});

describe('moveChoice', () => {
  it('clamps the cursor to the choices', () => {
    const brief = choiceStep(submitText(TITLE_STEP, 'Add CSV'));

    expect(moveChoice(brief, -1)).toMatchObject({ cursor: 0 });
    expect(moveChoice(moveChoice(moveChoice(brief, 1), 1), 1)).toMatchObject({ cursor: 2 });
  });
});

describe('pickChoice', () => {
  const brief = choiceStep(submitText(TITLE_STEP, 'Add CSV'));

  it('opens the one-line brief, the editor, or skips the brief', () => {
    expect(pickAt(brief, 0)).toEqual({ kind: 'step', step: { kind: 'brief-line', title: 'Add CSV' } });
    expect(pickAt(brief, 1)).toEqual({ kind: 'edit-brief', title: 'Add CSV' });
    expect(pickAt(brief, 2)).toEqual({ kind: 'step', step: { kind: 'size', title: 'Add CSV', brief: '', cursor: 0 } });
  });

  it('size choice sets size; intake leaves it unset', () => {
    const size = choiceStep(submitText({ kind: 'brief-line', title: 'Add CSV' }, 'Reports need CSV.'));

    expect(nextStep(pickAt(size, 0))).toMatchObject({ kind: 'start', size: undefined, cursor: 0 });
    expect(nextStep(pickAt(size, 1))).toMatchObject({ kind: 'start', size: 'small' });
    expect(nextStep(pickAt(size, 3))).toMatchObject({ kind: 'start', size: 'large' });
  });

  it('hold gives { source: tui }; start omits hold', () => {
    expect(pickAt(START, 0)).toEqual({ kind: 'submit', input: { title: 'Add CSV', brief: 'Reports need CSV.', after: [] } });
    expect(pickAt({ ...START, size: 'medium' }, 1)).toEqual({
      kind: 'submit',
      input: { title: 'Add CSV', brief: 'Reports need CSV.', after: [], size: 'medium', hold: { source: 'tui' } },
    });
  });
});

describe('stepAfterEditor', () => {
  it('returns to the brief choice with an error when the editor text is empty', () => {
    expect(stepAfterEditor('Add CSV', undefined)).toMatchObject({ kind: 'brief-choice', title: 'Add CSV', error: expect.any(String) });
  });

  it('moves to the size step with the edited brief', () => {
    expect(stepAfterEditor('Add CSV', 'Long brief')).toEqual({ kind: 'size', title: 'Add CSV', brief: 'Long brief', cursor: 0 });
  });
});

describe('briefChoiceError', () => {
  it('returns to the brief choice with the cursor on $EDITOR and the error shown', () => {
    const step = briefChoiceError('Add CSV', 'Editor exited with code 1.');

    expect(step).toEqual({ kind: 'brief-choice', title: 'Add CSV', cursor: BRIEF_CHOICES.indexOf('editor'), error: 'Editor exited with code 1.' });
    expect(pickChoice(choiceStep(step))).toEqual({ kind: 'edit-brief', title: 'Add CSV' });
  });
});

describe('textPrompt', () => {
  it('asks for the title, then for the brief using the same prompt as the brief choice row', () => {
    const briefRow = lineText(choiceLine(choiceStep(submitText(TITLE_STEP, 'Add CSV')), 200));

    expect(textPrompt(TITLE_STEP)).toBe('New task title:');
    expect(briefRow.startsWith(textPrompt({ kind: 'brief-line', title: 'Add CSV' }))).toBe(true);
  });
});

describe('newTaskConfirmation', () => {
  it('names the id, the size and whether the task started, queued or is held', () => {
    expect(newTaskConfirmation({ title: 'x', brief: '', after: [], size: 'small' }, result(true))).toBe('Created T-007, size small; started.');
    expect(newTaskConfirmation({ title: 'x', brief: '', after: [] }, result(false))).toBe('Created T-007; queued until a slot is free.');
    expect(newTaskConfirmation({ title: 'x', brief: '', after: [], hold: { source: 'tui' } }, result(false))).toBe(
      'Created T-007; held: press p to start it.',
    );
  });
});

describe('choiceLine', () => {
  it('shows the prompt, brackets the chosen option and dims the others', () => {
    const line = choiceLine(moveChoice(START, 1), 200);

    expect(lineText(line)).toBe('Start:  start now  [queue held]');
    expect(line.spans.find((piece) => piece.text === '[queue held]')).toMatchObject({ tone: 'bright', bold: true });
    expect(line.spans.find((piece) => piece.text === 'start now')).toMatchObject({ tone: 'dim' });
  });

  it('shows an error in red before the prompt and clips to the width', () => {
    const line = choiceLine(choiceStep(stepAfterEditor('Add CSV', undefined)), 10);

    expect(line.spans[0]).toMatchObject({ tone: 'red' });
    expect(lineText(line)).toHaveLength(10);
  });
});
