import { afterEach, describe, expect, it } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';
import { taskView } from '../testing/fake-factory-app.js';
import { customKeys, type KeysByScope } from '../testing/key-overrides.js';
import { KeybindingsFileFixture } from '../testing/keybindings-file-fixture.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';
import type { KeyBindingSet } from './key-binding-set.js';

const harnesses: TuiHarness[] = [];
const fixtures: KeybindingsFileFixture[] = [];

async function startedWith(views: TaskView[], keyBindings: KeyBindingSet): Promise<TuiHarness> {
  const h = TuiHarness.create(views, { keyBindings });
  harnesses.push(h);
  await h.start();
  return h;
}

function started(views: TaskView[], keys: KeysByScope): Promise<TuiHarness> {
  return startedWith(views, customKeys(keys));
}

function fileWith(yaml: string): KeybindingsFileFixture {
  const fixture = KeybindingsFileFixture.with(yaml);
  fixtures.push(fixture);
  return fixture;
}

afterEach(() => {
  harnesses.splice(0).forEach((h) => h.dispose());
  fixtures.splice(0).forEach((fixture) => fixture.dispose());
});

const CTRL_G = '\u0007';
const CTRL_N = '\u000e';
const AT_PLAN = [taskView('T-001', { status: 'awaiting_gate', stage: 'plan' })];

describe('approve remapped to g in keybindings.yml', () => {
  const REMAPPED = 'dashboard:\n  approve: [g]\n  graph: [G]\n';

  it('opens the approve prompt with g and not with a', async () => {
    const h = await startedWith(AT_PLAN, fileWith(REMAPPED).keybindings.load());

    await h.press('a');
    expect(h.frame()).not.toContain('Approve plan for T-001?');

    await h.press('g');
    expect(h.frame()).toContain('Approve plan for T-001? y/n');
  });

  it('shows g in the footer and the ? overlay, which ends with the file', async () => {
    const fixture = fileWith(REMAPPED);
    const h = await startedWith(AT_PLAN, fixture.keybindings.load());
    expect(h.frame()).toContain('g approve');
    expect(h.frame()).not.toContain('a approve');

    await h.press('?');
    const frames = [h.frame()];
    for (let press = 0; press < 120 && !frames.at(-1)?.includes('Custom keys from'); press += 1) {
      await h.press('j');
      frames.push(h.frame());
    }

    expect(frames.join('\n')).toMatch(/^│ g +Approve the gate the task waits on \(asks first\) \(in dashboard\)/m);
    expect(frames.at(-1)).toContain('Custom keys from');
  });
});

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

  it('names the dashboard key that starts a task the form created held', async () => {
    const h = await started([], { dashboard: { pause: ['ctrl+o'] } });

    await h.press('n', 'Add CSV', KEYS.enter);
    await h.press(KEYS.right, KEYS.right, KEYS.enter, KEYS.enter, KEYS.right, KEYS.enter);

    expect(h.statusRow()).toContain('held: press ctrl+o to start it.');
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

  it('submits and cancels the new-task form text with remapped keys, not with enter or esc', async () => {
    const h = await started([], { 'new-task-text': { 'form-submit-text': ['ctrl+n'], 'form-cancel': ['ctrl+g'] } });
    await h.press('n');
    expect(h.statusRow()).toContain('(ctrl+n for next, ctrl+g to cancel)');
    expect(h.footerRow()).toContain('ctrl+n next  ctrl+g cancel');

    await h.press('Add CSV', KEYS.enter, KEYS.esc);
    expect(h.statusRow()).toContain('New task title: Add CSV');

    await h.press(CTRL_N);
    expect(h.statusRow()).toContain('Brief:');

    await h.press(KEYS.enter, CTRL_G);
    expect(h.statusRow()).toContain('New task cancelled.');
    expect(h.app.newTask).not.toHaveBeenCalled();
  });
});
