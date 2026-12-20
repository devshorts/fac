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
  return {
    selected: taskView('T-002', { status: 'running' }),
    beforeReload: [taskView('T-001', { status })],
    detailShown: true,
  };
}

describe('typingInto', () => {
  it('is no prompt without a task', () => {
    expect(typingInto(undefined)).toBe(NO_PROMPT);
  });
});

describe('settledPromptFocus', () => {
  it('keeps the prompt of the selected task through a reload', () => {
    expect(settledPromptFocus(TYPING, { ...afterReload(), selected: taskView('T-001', { status: 'running' }) })).toBe(
      TYPING
    );
  });

  it('is lost as closed when a reload leaves the task selected but takes its messages', () => {
    const now = { ...afterReload(), selected: taskView('T-001', { status: 'done' }) };

    expect(settledPromptFocus(TYPING, now)).toEqual({ kind: 'lost', taskId: 'T-001', reason: 'closed' });
  });

  it('keeps typing when the selected task still takes messages', () => {
    const now = { ...afterReload(), selected: taskView('T-001', { status: 'paused' }) };

    expect(settledPromptFocus(TYPING, now)).toBe(TYPING);
  });

  it('keeps typing without a reload', () => {
    const now = { ...afterReload(), selected: taskView('T-001', { status: 'done' }), beforeReload: undefined };

    expect(settledPromptFocus(TYPING, now)).toBe(TYPING);
  });

  it('is lost when a reload takes the task away', () => {
    expect(settledPromptFocus(TYPING, afterReload())).toEqual({ kind: 'lost', taskId: 'T-001', reason: 'left-list' });
  });

  it('is lost when a reload leaves no task', () => {
    expect(settledPromptFocus(TYPING, { ...afterReload(), selected: undefined }).kind).toBe('lost');
  });

  it.each([
    { name: 'no reload took the task away', now: { ...afterReload(), beforeReload: undefined } },
    { name: 'the detail pane was hidden', now: { ...afterReload(), detailShown: false } },
    { name: 'the task took no messages before the reload', now: afterReload('done') },
    { name: 'the task was not listed before the reload', now: { ...afterReload(), beforeReload: [] } },
  ])('is no prompt when $name', ({ now }) => {
    expect(settledPromptFocus(TYPING, now)).toBe(NO_PROMPT);
  });

  it('stays lost, even when the task returns', () => {
    const lost = settledPromptFocus(TYPING, afterReload());

    expect(settledPromptFocus(lost, { ...afterReload(), selected: taskView('T-001', { status: 'running' }) })).toBe(
      lost
    );

    expect(settledPromptFocus(lost, { ...afterReload(), beforeReload: undefined })).toBe(lost);
  });

  it('stays no prompt', () => {
    expect(settledPromptFocus(NO_PROMPT, afterReload())).toBe(NO_PROMPT);
  });
});

describe('lostPromptNotice', () => {
  it.each([
    { reason: 'left-list', key: 'esc', text: 'T-001 left the list: press esc to use the list keys (its draft stays).' },
    {
      reason: 'left-list',
      key: undefined,
      text: 'T-001 left the list: click a task to use the list keys (its draft stays).',
    },
    {
      reason: 'closed',
      key: 'esc',
      text: 'T-001 no longer takes messages: press esc to use the list keys (its draft stays).',
    },
    {
      reason: 'closed',
      key: undefined,
      text: 'T-001 no longer takes messages: click a task to use the list keys (its draft stays).',
    },
    { reason: 'left-gate', key: 'esc', text: 'T-001 left the gate: press esc to use the list keys (its draft stays).' },
  ] as const)('names the task and what releases the keys for $reason and key $key', ({ reason, key, text }) => {
    expect(lostPromptNotice({ taskId: 'T-001', reason }, key)).toBe(text);
  });
});
