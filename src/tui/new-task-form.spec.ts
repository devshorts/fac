import { describe, expect, it } from 'vitest';

import type { NewTaskResult } from '../engine/engine-contracts.js';
import type { TaskState } from '../tasks/task-state.js';

import { customKeys } from '../testing/key-overrides.js';
import { untilStopMessage } from '../views/brainstorm-text.js';
import { DEFAULT_KEY_BINDINGS } from './key-binding-set.js';
import {
  blankForm,
  EMPTY_BRIEF_ERROR,
  formInput,
  formStatus,
  newTaskConfirmation,
  openForm,
  toggleBrainstorm,
} from './new-task-form.js';

function result(started: boolean): NewTaskResult {
  return { task: { id: 'T-007' } as TaskState, started };
}

describe('openForm', () => {
  it('opens the form empty, or with a text to start from', () => {
    expect(openForm()).toEqual({});
    expect(openForm('Add CSV')).toEqual({ initialText: 'Add CSV' });
  });
});

describe('formInput', () => {
  it('passes the text as the brief with no title, size or hold', () => {
    expect(formInput('Add CSV\nfor reports', {})).toEqual({ brief: 'Add CSV\nfor reports', after: [] });
  });

  it('starts the task in brainstorm mode only with the flag on', () => {
    expect(formInput('x', { brainstorm: true })).toEqual({ brief: 'x', after: [], brainstorm: true });
  });
});

describe('toggleBrainstorm', () => {
  it('turns the flag on and off again, and drops the error', () => {
    const on = toggleBrainstorm(blankForm({}));

    expect(on).toEqual({ brainstorm: true });
    expect(toggleBrainstorm(on)).toEqual({});
  });

  it('keeps the text the input opened with', () => {
    expect(toggleBrainstorm(openForm('Add CSV'))).toEqual({ initialText: 'Add CSV', brainstorm: true });
  });
});

describe('blankForm', () => {
  it('keeps the flag', () => {
    expect(blankForm({ brainstorm: true })).toEqual({ error: EMPTY_BRIEF_ERROR, brainstorm: true });
    expect(blankForm({})).toEqual({ error: EMPTY_BRIEF_ERROR });
  });
});

describe('formStatus', () => {
  it('asks for the text and names the keys', () => {
    expect(formStatus(openForm(), DEFAULT_KEY_BINDINGS)).toEqual({
      text: 'New task: type what it should do  (enter to create, esc to cancel)',
      error: false,
    });
  });

  it('says when the task starts in brainstorm mode', () => {
    expect(formStatus({ brainstorm: true }, DEFAULT_KEY_BINDINGS).text).toBe(
      'New task, brainstorm first: type what it should do  (enter to create, esc to cancel)'
    );
  });

  it('shows the blank-text error instead', () => {
    expect(formStatus(blankForm({}), DEFAULT_KEY_BINDINGS)).toEqual({ text: EMPTY_BRIEF_ERROR, error: true });
  });

  it.each([
    {
      name: 'remapped keys',
      keys: { 'form-submit-text': ['ctrl+n', 'enter'], 'form-cancel': ['ctrl+g'] },
      hint: '  (ctrl+n to create, ctrl+g to cancel)',
    },
    { name: 'only the bound key', keys: { 'form-cancel': [] }, hint: '  (enter to create)' },
    { name: 'no keys', keys: { 'form-submit-text': [], 'form-cancel': [] }, hint: '' },
  ])('names $name in the hint', ({ keys, hint }) => {
    const status = formStatus(openForm(), customKeys({ 'new-task-text': keys }));

    expect(status.text).toBe(`New task: type what it should do${hint}`);
  });
});

describe('newTaskConfirmation', () => {
  it('names the id, the size and whether the task started or queued', () => {
    expect(newTaskConfirmation({ brief: 'x', after: [], size: 'small' }, result(true), 'p')).toBe(
      'Created T-007, size small; started.'
    );

    expect(newTaskConfirmation({ brief: 'x', after: [] }, result(false), 'p')).toBe(
      'Created T-007; queued until a slot is free.'
    );
  });

  it.each([
    { startKey: 'p', expected: 'Created T-007; held: press p to start it.' },
    { startKey: 'ctrl+p', expected: 'Created T-007; held: press ctrl+p to start it.' },
    { startKey: undefined, expected: 'Created T-007; held.' },
  ])('names the key $startKey that starts a held task', ({ startKey, expected }) => {
    expect(newTaskConfirmation({ brief: 'x', after: [], hold: { source: 'tui' } }, result(false), startKey)).toBe(
      expected
    );
  });

  it('says when the task holds for a talk', () => {
    expect(newTaskConfirmation({ brief: 'x', after: [], brainstorm: true }, result(false), 'p')).toBe(
      `Created T-007; queued until a slot is free. ${untilStopMessage('T-007')}`
    );
  });
});
