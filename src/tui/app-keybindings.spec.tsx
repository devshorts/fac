import { afterEach, describe, expect, it } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';
import { taskView } from '../testing/fake-factory-app.js';
import { customKeys, type KeysByScope } from '../testing/key-overrides.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';

const harnesses: TuiHarness[] = [];

async function started(views: TaskView[], keys: KeysByScope): Promise<TuiHarness> {
  const h = TuiHarness.create(views, { keyBindings: customKeys(keys) });
  harnesses.push(h);
  await h.start();
  return h;
}

afterEach(() => {
  harnesses.splice(0).forEach((h) => h.dispose());
});

const CTRL_G = '\u0007';
const AT_PLAN = [taskView('T-001', { status: 'awaiting_gate', stage: 'plan' })];

describe('text that names a key', () => {
  it.each([
    { name: 'a remapped', keys: { dashboard: { new: ['ctrl+n'] } }, text: 'No tasks. Press ctrl+n to create one.' },
    { name: 'no', keys: { dashboard: { new: [] } }, text: 'No tasks. Run fac new to create one.' },
  ])('tells an empty list how to create a task with $name key', async ({ keys, text }) => {
    const h = await started([], keys);

    expect(h.frame()).toContain(text);
  });

  it.each([
    { name: 'remapped keys', confirm: { 'confirm-yes': ['ctrl+y', 'Y'], 'confirm-no': ['esc'] }, text: 'Approve plan for T-001? ctrl+y/esc' },
    { name: 'the yes key alone', confirm: { 'confirm-no': [] }, text: 'Approve plan for T-001? y' },
    { name: 'no keys', confirm: { 'confirm-yes': [], 'confirm-no': [] }, text: 'Approve plan for T-001?' },
  ])('asks to approve with $name', async ({ confirm, text }) => {
    const h = await started(AT_PLAN, { confirm });

    await h.press('a');

    expect(h.frame().split('\n').map((line) => line.trimEnd())).toContain(text);
  });

  it.each([
    { name: 'the remapped tab bar key', keys: { tabs: { 'nav-down': ['ctrl+d'] } }, text: '> ctrl+d to type a message' },
    { name: 'no key', keys: { tabs: { 'nav-down': [] } }, text: '> type a message' },
  ])('names $name in the idle Chat input', async ({ keys, text }) => {
    const h = await started([taskView('T-001', { status: 'running' })], keys);

    await h.press(KEYS.enter, KEYS.right);

    expect(h.activeTab()).toBe('Chat');
    expect(h.frame()).toContain(text);
  });

  it('names the remapped prompt key in the detail pane', async () => {
    const h = await started(AT_PLAN, { dashboard: { 'focus-prompt': ['ctrl+o'] } });

    expect(h.frame()).toContain('> ctrl+o: reply to the gate');
  });
});

describe('remapped keys in a text input', () => {
  it('runs a remapped key in the Chat input and keeps its letters as text', async () => {
    const h = await started([taskView('T-001', { status: 'running' })], { input: { 'nav-back': ['ctrl+g'] } });
    await h.press(KEYS.enter, KEYS.right, KEYS.down);
    expect(h.frame()).toContain('ctrl+g leave input');

    await h.press('going', CTRL_G);

    expect(h.frame()).toContain('going');
    expect(h.tabCue()).toBe('tabs');
  });
});
