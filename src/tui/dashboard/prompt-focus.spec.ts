import { describe, expect, it } from 'vitest';

import type { TaskStatus } from '../../tasks/task-state.js';

import { taskView } from '../../testing/fake-factory-app.js';
import {
  lostPromptNotice,
  NO_PROMPT,
  type PromptSurroundings,
  settledPromptFocus,
  typingInto,
} from './prompt-focus.js';

const TYPING = typingInto('T-001');

function afterReload(status: TaskStatus = 'running'): PromptSurroundings {
  return { selectedId: 'T-002', beforeReload: [taskView('T-001', { status })], detailShown: true };
}

describe('typingInto', () => {
  it('is no prompt without a task', () => {
    expect(typingInto(undefined)).toBe(NO_PROMPT);
  });
});

describe('settledPromptFocus', () => {
  it('keeps the prompt of the selected task through a reload', () => {
    expect(settledPromptFocus(TYPING, { ...afterReload(), selectedId: 'T-001' })).toBe(TYPING);
  });

  it('is lost when a reload takes the task away', () => {
    expect(settledPromptFocus(TYPING, afterReload())).toEqual({ kind: 'lost', taskId: 'T-001' });
  });

  it('is lost when a reload leaves no task', () => {
    expect(settledPromptFocus(TYPING, { ...afterReload(), selectedId: undefined }).kind).toBe('lost');
  });

  it.each([
    { name: 'no reload took the task away', now: { ...afterReload(), beforeReload: undefined } },
    { name: 'the detail pane was hidden', now: { ...afterReload(), detailShown: false } },
    { name: 'the task took no messages before the reload', now: afterReload('paused') },
    { name: 'the task was not listed before the reload', now: { ...afterReload(), beforeReload: [] } },
  ])('is no prompt when $name', ({ now }) => {
    expect(settledPromptFocus(TYPING, now)).toBe(NO_PROMPT);
  });

  it('stays lost, even when the task returns', () => {
    const lost = settledPromptFocus(TYPING, afterReload());

    expect(settledPromptFocus(lost, { ...afterReload(), selectedId: 'T-001' })).toBe(lost);
    expect(settledPromptFocus(lost, { ...afterReload(), beforeReload: undefined })).toBe(lost);
  });

  it('stays no prompt', () => {
    expect(settledPromptFocus(NO_PROMPT, afterReload())).toBe(NO_PROMPT);
  });
});

describe('lostPromptNotice', () => {
  it.each([
    { key: 'esc', text: 'T-001 left the list: press esc to use the list keys (its draft stays).' },
    { key: undefined, text: 'T-001 left the list: click a task to use the list keys (its draft stays).' },
  ])('names the task and what releases the keys for key $key', ({ key, text }) => {
    expect(lostPromptNotice('T-001', key)).toBe(text);
  });
});
