import { describe, expect, it, onTestFinished } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';
import type { KeyBindingSet } from './key-binding-set.js';

import { GitError } from '../git/git-error.js';
import { longChangedFile, sampleChangeSet } from '../testing/changed-file-fixtures.js';
import { taskView } from '../testing/fake-factory-app.js';
import { GateFixture } from '../testing/gate-fixture.js';
import { customKeys, type KeysByScope } from '../testing/key-overrides.js';
import { KeybindingsFileFixture } from '../testing/keybindings-file-fixture.js';
import { numberedLines } from '../testing/numbered-lines.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';

/** A harness that disposes itself when the test ends. */
function harnessWith(views: TaskView[], keyBindings: KeyBindingSet): TuiHarness {
  const h = TuiHarness.create(views, { size: { columns: 120 }, appProps: { keyBindings } });

  onTestFinished(() => {
    h.dispose();
  });

  return h;
}

async function startedWith(
  views: TaskView[],
  keyBindings: KeyBindingSet,
  files: Record<string, string> = {}
): Promise<TuiHarness> {
  const h = harnessWith(views, keyBindings);

  Object.entries(files).forEach(([name, content]) => {
    h.writeTaskFile('T-001', name, content);
  });

  await h.start();

  return h;
}

function started(views: TaskView[], keys: KeysByScope): Promise<TuiHarness> {
  return startedWith(views, customKeys(keys));
}

function fileWith(yaml: string): KeybindingsFileFixture {
  const fixture = KeybindingsFileFixture.with(yaml);

  onTestFinished(() => {
    fixture.dispose();
  });

  return fixture;
}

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

    for (let press = 0; press < 129 && !frames.at(-1)?.includes('Custom keys from'); press += 1) {
      await h.press('j');
      frames.push(h.frame());
    }

    expect(frames.join('\n')).toMatch(/^│ g +Approve the gate the task waits on \(asks first\) \(in dashboard\)/m);
    expect(frames.at(-1)).toContain('Custom keys from');
  });
});

describe('scroll keys remapped in the approve prompt', () => {
  it('scrolls with the new keys only and names them in the footer', async () => {
    const REMAPPED = 'confirm:\n  nav-down: [d]\n  nav-up: [u]\n';
    const plan = numberedLines(80, 'step').join('\n\n');
    const h = await startedWith(AT_PLAN, fileWith(REMAPPED).keybindings.load(), { 'plan.md': plan });

    await h.press(KEYS.enter, 'a');
    expect(h.footerRow()).toContain('u/d scroll');
    expect(h.frame()).toContain('lines 1-');

    await h.press('d', 'd');
    expect(h.frame()).toContain('lines 3-');

    await h.press('u');
    expect(h.frame()).toContain('lines 2-');

    await h.press('j', KEYS.down, 'k', 'k', KEYS.up);
    expect(h.frame()).toContain('lines 2-');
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
    {
      name: 'remapped keys',
      confirm: { 'confirm-yes': ['ctrl+y', 'Y'], 'confirm-no': ['esc'] },
      text: 'Approve plan for T-001? ctrl+y/esc',
    },
    { name: 'the yes key alone', confirm: { 'confirm-no': [] }, text: 'Approve plan for T-001? y' },
    { name: 'no keys', confirm: { 'confirm-yes': [], 'confirm-no': [] }, text: 'Approve plan for T-001?' },
  ])('asks to approve with $name', async ({ confirm, text }) => {
    const h = await started(AT_PLAN, { confirm });

    await h.press('a');

    expect(
      h
        .frame()
        .split('\n')
        .map(line => line.trimEnd())
    ).toContain(text);
  });

  it.each([
    {
      name: 'the remapped tab bar key',
      keys: { tabs: { 'nav-down': ['ctrl+d'] } },
      text: '> ctrl+d to type a message',
    },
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

  it.each([
    {
      name: 'the first remapped key',
      openView: ['ctrl+o', 'o'],
      text: 'ctrl+o: open the task; its Brief tab shows the whole brief',
    },
    { name: 'no key', openView: [], text: "The task's Brief tab shows the whole brief" },
  ])('names $name that opens a task under the summary of its brief', async ({ openView, text }) => {
    const h = await startedWith(
      [taskView('T-001', { status: 'ready', queueRank: 'a0' })],
      customKeys({ dashboard: { 'open-view': openView } }),
      { 'brief.md': '# Export\n\nOpening words.\n' }
    );

    expect(h.frame()).toContain(text);
    expect(h.frame()).not.toContain('enter: open the task');
  });
});

describe('remapped keys of the gate questions', () => {
  async function atGate(keys: KeysByScope): Promise<TuiHarness> {
    const h = harnessWith(AT_PLAN, customKeys(keys));
    h.writeTaskFile('T-001', 'gate.json', GateFixture.validGateFile('plan'));
    await h.start();

    return h;
  }

  it('moves the highlight with n and names it in the footer', async () => {
    const h = await atGate({ gate: { 'gate-down': ['n'] } });

    await h.press(KEYS.right, 'n');

    expect(h.frame()).toContain(' > ( ) Postgres');
    expect(h.footerRow()).toContain('up/n move');
  });

  it('names the remapped key that focuses them', async () => {
    const h = await atGate({ dashboard: { 'focus-gate': ['ctrl+g'] } });
    expect(h.footerRow()).toMatch(/^ctrl\+g answer questions {2}/);

    await h.press(CTRL_G);

    expect(h.frame()).toContain(' > ( ) Redis');
  });

  it('names no key when none focuses them', async () => {
    const h = await atGate({ dashboard: { 'focus-gate': [] } });

    expect(h.frame()).toContain('Waiting at the plan gate');
    expect(h.footerRow()).not.toContain('answer questions');
    expect(h.footerRow()).toContain('/ find');
  });

  it('picks, types, sends and cancels with remapped keys only', async () => {
    const h = await atGate({
      gate: { 'gate-pick': ['ctrl+g'], 'gate-submit': ['s'] },
      'gate-input': { 'gate-text-done': ['ctrl+n'] },
      'gate-confirm': { 'confirm-yes': ['Y'], 'confirm-no': ['N'] },
    });

    await h.press(KEYS.right);
    expect(h.footerRow()).toContain('ctrl+g pick  s submit');

    await h.press(KEYS.enter, 'a');
    expect(h.frame()).toContain('0 of 2 answered');

    await h.press(KEYS.down, KEYS.down, CTRL_G);
    expect(h.footerRow().trim()).toBe('ctrl+n done');

    await h.press('z', KEYS.enter, CTRL_N);
    expect(h.frame()).toContain(' > (x) Other: z');

    await h.press('s');
    expect(h.statusRow()).toContain('Send 1 of 2 answers for T-001? Y/N');
    expect(h.footerRow().trim()).toBe('Y send  N cancel');

    await h.press('y', 'N');
    expect(h.app.answer).not.toHaveBeenCalled();

    await h.press('s', 'Y');
    expect(h.app.answer).toHaveBeenCalledTimes(1);
  });
});

describe('clear-search remapped in the task list', () => {
  it('clears the status message with a remapped key, not with esc', async () => {
    const h = await started([taskView('T-001', { status: 'running' })], { dashboard: { 'clear-search': ['ctrl+g'] } });
    h.app.resumeTarget.mockReturnValue({ argv: ['agent'], cwd: '.', sessionName: 's' });

    await h.press('c', KEYS.esc);
    expect(h.statusRow()).toContain('Copied: ');

    await h.press(CTRL_G);
    expect(h.statusRow().trim()).toBe('');
  });
});

describe('keys the Files tab names', () => {
  const TO_FILES = [KEYS.enter, 'l', 'l', 'l', 'l', KEYS.down];

  it.each([
    {
      name: 'the remapped key',
      keys: { diff: { 'show-more': ['ctrl+n'] } },
      text: 'Showing 500 of 1241 lines. ctrl+n shows 500 more.',
    },
    { name: 'no key', keys: { diff: { 'show-more': [] } }, text: 'Showing 500 of 1241 lines.' },
  ])('names $name that shows more of a long diff', async ({ keys, text }) => {
    const h = await started([taskView('T-001', { status: 'running' })], keys);
    h.app.changeSet.mockResolvedValue(sampleChangeSet([longChangedFile()]));
    await h.press(...TO_FILES, KEYS.right, ']');

    const row = h
      .frame()
      .split('\n')
      .find(line => line.includes('Showing 500'));

    expect(row?.slice(row.indexOf('Showing')).replace(/ *│.*$/, '')).toBe(text);
  });

  it('names the remapped key that reads the changes again after a failure', async () => {
    const h = await started([taskView('T-001', { status: 'running' })], { files: { 'refresh-changes': ['ctrl+n'] } });
    h.app.changeSet.mockRejectedValue(new GitError(['diff'], 'fatal: bad object'));

    await h.press(...TO_FILES);

    expect(h.frame()).toContain('ctrl+n retries.');
  });

  it('leaves the retry row out when no key reads the changes again', async () => {
    const h = await started([taskView('T-001', { status: 'running' })], { files: { 'refresh-changes': [] } });
    h.app.changeSet.mockRejectedValue(new GitError(['diff'], 'fatal: bad object'));

    await h.press(...TO_FILES);

    expect(h.frame()).toContain('fatal: bad object');
    expect(h.frame()).not.toContain('retries');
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

describe("the stage picker's keys in keybindings.yml", () => {
  it("remaps the stage picker's keys", async () => {
    const file = fileWith('dashboard:\n  resume-from: [y]\nstage-pick:\n  stage-prev: [p]\n');
    const views = [taskView('T-001', { status: 'blocked', stage: 'design' })];
    const h = await startedWith(views, file.keybindings.load());
    await h.resize({ columns: 120, rows: 40 });
    expect(h.footerRow()).toContain('y back to stage');

    await h.press('b');
    expect(h.frame()).not.toContain('Resume T-001 from:');

    await h.press('y');
    expect(h.statusRow()).toContain('Resume T-001 from:');
    expect(h.footerRow()).toContain('p/right stage');

    await h.press(KEYS.left, 'p', KEYS.enter);
    expect(h.app.resume).toHaveBeenCalledExactlyOnceWith('T-001', { from: 'synthesize' });
  });

  it('reports a stage picker conflict', () => {
    const file = fileWith('stage-pick:\n  stage-prev: [l]\n');

    expect(() => file.keybindings.load()).toThrow('l is bound to both stage-prev and stage-next');
  });
});
