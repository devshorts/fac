import { describe, expect, it, onTestFinished } from 'vitest';

import type { TaskStatus } from '../tasks/task-state.js';

import { changedFile, changedHunk, sampleChangeSet } from '../testing/changed-file-fixtures.js';
import { taskView } from '../testing/fake-factory-app.js';
import { customKeys, type KeysByScope } from '../testing/key-overrides.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';
import { DEFAULT_KEY_BINDINGS } from './key-binding-set.js';

const INSERT = '-- INSERT --';
const NORMAL = '-- NORMAL --';
const CTRL_G = '\u0007';
const CHANGES = sampleChangeSet([changedFile('src/app.ts', { hunks: [changedHunk({ start: 1, lines: ['+one'] })] })]);

const CHAT = [KEYS.enter, 't'];
const FILES_INPUT = [KEYS.enter, 'l', 'l', 'l', 'l', KEYS.down, 'm'];

interface Opening {
  readonly status?: TaskStatus;
  readonly driverAlive?: boolean;
  readonly editMode?: 'emacs' | 'vim';
  readonly keys?: KeysByScope;
}

/** A gate whose agent hears messages typed under its questions. */
const TALK_GATE: Opening = { status: 'awaiting_gate', driverAlive: true };

/** The dashboard with T-001 selected, in vim mode unless the test says otherwise. */
async function started(opening: Opening = {}): Promise<TuiHarness> {
  const { status = 'running', driverAlive, editMode = 'vim', keys } = opening;
  const view = taskView('T-001', { status, stage: 'plan', ...(driverAlive === undefined ? {} : { driverAlive }) });

  const h = TuiHarness.create([view], {
    appProps: { editMode, keyBindings: keys === undefined ? DEFAULT_KEY_BINDINGS : customKeys(keys) },
  });

  onTestFinished(() => {
    h.dispose();
  });

  h.app.changeSet.mockResolvedValue(CHANGES);
  await h.start();

  return h;
}

describe('text inputs in vim mode', () => {
  it.each([
    { name: 'the reply line', keys: ['r'] },
    { name: 'the new-task form', keys: ['n'] },
    { name: 'the dashboard prompt', keys: ['m'] },
    { name: 'Chat', keys: CHAT },
    { name: 'the Files message', keys: FILES_INPUT },
    { name: 'the message at a gate', keys: ['m'], opening: TALK_GATE },
  ])('opens $name in INSERT', async ({ keys, opening }) => {
    const h = await started(opening);

    await h.press(...keys);
    await h.type('abc');

    expect(h.frame()).toMatch(/abc .*-- INSERT --/);
  });

  it('closes the reply line on the second esc', async () => {
    const h = await started();
    await h.press('r');
    await h.type('abc');

    await h.press(KEYS.esc);
    expect(h.statusRow()).toMatch(/abc +-- NORMAL --/);

    await h.press(KEYS.esc);
    expect(h.statusRow()).toContain('Cancelled.');
    expect(h.app.reply).not.toHaveBeenCalled();
  });

  it.each([
    { name: 'Chat', keys: CHAT },
    { name: 'the message at a gate', keys: ['m'], opening: TALK_GATE },
  ])('leaves $name on the second esc and keeps the draft, in INSERT', async ({ keys, opening }) => {
    const h = await started(opening);
    await h.press(...keys);
    await h.type('abc');

    await h.press(KEYS.esc);
    expect(h.frame()).toMatch(/> abc +-- NORMAL --/);

    await h.press(KEYS.esc);
    expect(h.frame()).not.toContain(NORMAL);
    expect(h.frame()).not.toContain('Cancelled.');

    await h.press(...keys.slice(-1));
    expect(h.frame()).toMatch(/> abc +-- INSERT --/);
  });

  it('opens a draft in INSERT with nothing to undo after another key left it', async () => {
    const h = await started({ keys: { input: { 'nav-back': ['ctrl+g'] } } });
    await h.press(...CHAT);
    await h.type('abc');
    await h.press(KEYS.esc, 'x', CTRL_G, 't');

    expect(h.frame()).toMatch(/> ab +-- INSERT --/);

    await h.press(KEYS.esc, 'u');
    expect(h.frame()).toMatch(/> ab +-- NORMAL --/);
  });

  it.each([
    { name: 'the dashboard prompt', keys: ['m'] },
    { name: 'Chat', keys: CHAT },
    { name: 'the Files message', keys: FILES_INPUT },
  ])('wraps a long draft of $name and follows the cursor to a hidden row', async ({ keys }) => {
    const h = await started();
    await h.press(...keys);

    await h.press(`first ${'word '.repeat(300)}last`);
    expect(h.frame()).toMatch(/\^ word .*-- INSERT --/);
    expect(h.frame()).toMatch(/ last/);

    await h.press(KEYS.esc, '0');
    expect(h.frame()).toMatch(/> first word .*-- NORMAL --/);
  });

  it('runs esc and a command that arrive in one read', async () => {
    const h = await started();
    await h.press(...CHAT);
    await h.type('hello world');

    await h.press('\u001Bdw');

    expect(h.frame()).toMatch(/> hello worl +-- NORMAL --/);
  });

  it.each([
    { name: 'the reply line', keys: ['r'], status: 'awaiting_gate', method: 'reply', args: ['T-001', 'world', 'tui'] },
    { name: 'Chat', keys: CHAT, status: 'running', method: 'say', args: ['T-001', 'world'] },
  ] as const)('sends the edited text of $name', async ({ keys, status, method, args }) => {
    const h = await started({ status });
    await h.press(...keys);
    await h.type('hello world');

    await h.press(KEYS.esc, '0', 'dw', KEYS.enter);

    expect(h.app[method].mock.calls).toEqual([args]);
  });

  it.each([
    { name: 'the reply line', keys: ['r'] },
    { name: 'the dashboard prompt', keys: ['m'] },
    { name: 'Chat', keys: CHAT },
  ])('keeps the NORMAL keys of $name from the dashboard', async ({ keys }) => {
    const h = await started();
    await h.press(...keys);
    await h.type('abc');

    await h.press(KEYS.esc, 'h', 'j', 'k', 'l', 'q', 'p', 's', 'x', 'V', 'a');

    expect(h.frame()).toMatch(/ab .*-- INSERT --/);
    expect(h.app.pause).not.toHaveBeenCalled();
    expect(h.app.stop).not.toHaveBeenCalled();
    expect(h.app.previewCancel).not.toHaveBeenCalled();
  });
});

describe('the footer of a vim input', () => {
  it.each([
    { name: 'Chat', keys: CHAT, leave: 'esc leave input' },
    { name: 'the Files message', keys: FILES_INPUT, leave: 'esc leave input' },
    { name: 'the dashboard prompt', keys: ['m'], leave: 'esc leave prompt' },
    { name: 'the new-task form', keys: ['n'], leave: 'esc cancel' },
    { name: 'the message at a gate', keys: ['m'], leave: 'esc leave input', opening: TALK_GATE },
  ])('says what esc does in $name', async ({ keys, leave, opening }) => {
    const h = await started(opening);

    await h.press(...keys);
    expect(h.footerRow()).toContain('esc normal mode');
    expect(h.footerRow()).not.toContain(leave);

    await h.press(KEYS.esc);
    expect(h.footerRow()).toContain(leave);

    await h.press('i');
    expect(h.footerRow()).toContain('esc normal mode');
  });

  it('keeps naming a leave key other than esc', async () => {
    const h = await started({ keys: { input: { 'nav-back': ['ctrl+g'] } } });

    await h.press(...CHAT);

    expect(h.footerRow()).toContain('ctrl+g leave input');
    expect(h.footerRow()).not.toContain('normal mode');
  });

  it('starts over when the new-task form opens again', async () => {
    const h = await started();
    await h.press('n', KEYS.esc, KEYS.esc);
    expect(h.statusRow()).toContain('New task cancelled.');

    await h.press('n');

    expect(h.statusRow()).toContain(INSERT);
    expect(h.footerRow()).toContain('esc normal mode');
  });
});

describe('the new-task form', () => {
  it('starts each text step in INSERT with no text', async () => {
    const h = await started();
    await h.press('n');
    await h.type('abc');
    await h.press(KEYS.esc);
    expect(h.statusRow()).toMatch(/abc +-- NORMAL --/);

    await h.press(KEYS.enter);
    await h.waitFor(() => h.statusRow().includes('Brief:'));
    await h.press(KEYS.enter);

    expect(h.statusRow()).toMatch(/Brief: +-- INSERT --/);
    expect(h.footerRow()).toContain('esc normal mode');
  });

  it('drops a cancelled title', async () => {
    const h = await started();
    await h.press('n');
    await h.type('abc');
    await h.press(KEYS.esc, KEYS.esc, 'n');

    expect(h.statusRow()).toContain(INSERT);
    expect(h.statusRow()).not.toContain('abc');
  });

  it('drops keys read together with the enter that ends a step', async () => {
    const h = await started({ editMode: 'emacs' });
    await h.press('n');

    await h.press('ab\u007F\r\u007Fzzz');
    await h.waitFor(() => h.statusRow().includes('Brief:'));
    await h.press(KEYS.enter);

    expect(h.statusRow()).toContain('Brief:');
    expect(h.statusRow()).toContain('enter for next');
    expect(h.statusRow()).not.toContain('zzz');
  });
});

describe('V', () => {
  it('switches the mode of the next input', async () => {
    const h = await started({ editMode: 'emacs' });

    await h.press('V');
    expect(h.statusRow()).toContain('Edit mode: vim.');
    await h.press('r');
    expect(h.statusRow()).toContain(INSERT);

    await h.press(KEYS.esc, KEYS.esc, 'V');
    expect(h.statusRow()).toContain('Edit mode: emacs (plain typing).');
    await h.press('r');
    expect(h.statusRow()).not.toContain(INSERT);
    expect(h.statusRow()).toContain('esc to cancel');
  });

  it('turns a kept draft into plain text and back', async () => {
    const h = await started();
    await h.press(...CHAT);
    await h.type('abc');

    await h.press(KEYS.esc, KEYS.esc, 'V', 't');
    expect(h.frame()).toContain('> abc');
    expect(h.frame()).not.toContain(INSERT);

    await h.press(KEYS.esc, 'V', 't');
    expect(h.frame()).toMatch(/> abc +-- INSERT --/);
  });
});

describe('plain typing', () => {
  it.each([
    { name: 'the reply line', keys: ['r'] },
    { name: 'the dashboard prompt', keys: ['m'] },
    { name: 'Chat', keys: CHAT },
  ])('shows no mode in $name and closes it on the first esc', async ({ keys }) => {
    const h = await started({ editMode: 'emacs' });
    await h.press(...keys);
    await h.type('abc');

    expect(h.frame()).not.toContain(INSERT);

    await h.press(KEYS.esc);

    expect(h.frame()).not.toContain(NORMAL);
    expect(h.footerRow()).not.toMatch(/leave|normal mode/);
  });
});
