import { describe, expect, it, onTestFinished } from 'vitest';

import type { TaskStatus } from '../tasks/task-state.js';

import { changedFile, changedHunk, sampleChangeSet } from '../testing/changed-file-fixtures.js';
import { taskView } from '../testing/fake-factory-app.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';
import { PALETTE } from '../views/palette.js';

const CONFIRMATION = 'Copied: ';
const ERROR = 'driver refused';
const POLL_MS = 20;
/** From the tab bar of a task view just opened. */
const TO_BRIEF = ['l', 'l'];
const TO_CONTEXT = ['l', 'l', 'l'];
const TO_FILES = ['l', 'l', 'l', 'l'];

interface Opening {
  /** One task per status: T-001, T-002 and so on. */
  readonly statuses?: readonly TaskStatus[];
  readonly pollMs?: number;
  /** The directory the copied command changes to. */
  readonly cwd?: string;
}

/** The dashboard, where c shows a confirmation and p on a running task an error; closed when the test ends. */
class StatusScreen {
  private constructor(readonly h: TuiHarness) {}

  static async open(options: Opening = {}): Promise<StatusScreen> {
    const { statuses = ['running', 'running'], pollMs, cwd = '.' } = options;

    const h = TuiHarness.create(
      statuses.map((status, index) => taskView(`T-00${index + 1}`, { status })),
      { appProps: { pollMs } }
    );

    onTestFinished(() => {
      h.dispose();
    });

    h.writeTaskFile('T-001', 'brief.md', 'brief body');

    h.app.changeSet.mockResolvedValue(
      sampleChangeSet([changedFile('src/app.ts', { hunks: [changedHunk({ start: 1, lines: ['+first'] })] })])
    );

    h.app.resumeTarget.mockReturnValue({ argv: ['agent'], cwd, sessionName: 's' });

    h.app.pause.mockImplementation(() => {
      throw new Error(ERROR);
    });

    await h.start();

    return new StatusScreen(h);
  }

  /** Presses c; throws when the confirmation does not show. */
  async showConfirmation(): Promise<void> {
    await this.h.press('c');
    await this.h.waitFor(() => this.text().includes(CONFIRMATION));
  }

  /** Presses p; throws when the error does not show. */
  async showError(): Promise<void> {
    await this.h.press('p');
    await this.h.waitFor(() => this.text().includes(ERROR));
  }

  text(): string {
    return this.h.statusRow().trim();
  }
}

describe('esc in the task list', () => {
  it('esc clears a confirmation in the task list and keeps the selection', async () => {
    const screen = await StatusScreen.open();
    await screen.h.press('j');
    await screen.showConfirmation();

    await screen.h.press(KEYS.esc);

    expect(screen.text()).toBe('');
    expect(screen.h.selectedTaskId()).toBe('T-002');
  });

  it('esc clears an error in the task list', async () => {
    const screen = await StatusScreen.open();
    await screen.showError();
    expect(screen.h.styledFrame().styleOf(ERROR)?.fg).toBe(PALETTE.red);

    await screen.h.press(KEYS.esc);

    expect(screen.text()).toBe('');
  });
});

describe('esc in the task view', () => {
  it('one esc on the tab bar closes the view and clears the message', async () => {
    const screen = await StatusScreen.open();
    await screen.h.press(KEYS.enter);
    await screen.showConfirmation();

    await screen.h.press(KEYS.esc);

    expect(screen.h.activeTab()).toBeUndefined();
    expect(screen.text()).toBe('');
  });

  it.each([
    { name: 'Overview', keys: [KEYS.down] },
    { name: 'Brief', keys: [...TO_BRIEF, KEYS.down] },
    { name: 'Log', keys: ['L'] },
    { name: 'the Context list', keys: [...TO_CONTEXT, KEYS.down] },
    { name: 'the Files list', keys: [...TO_FILES, KEYS.down] },
  ])('esc in $name clears the message and steps back to the tab bar', async ({ keys }) => {
    const screen = await StatusScreen.open();
    await screen.h.press(KEYS.enter, ...keys);
    expect(screen.h.tabCue()).toBe('panel');
    await screen.showConfirmation();

    await screen.h.press(KEYS.esc);

    expect(screen.h.tabCue()).toBe('tabs');
    expect(screen.text()).toBe('');
  });

  it.each([
    { name: 'the Context reader', keys: [...TO_CONTEXT, KEYS.down, KEYS.right], footer: 'esc back to context' },
    { name: 'the Files diff', keys: [...TO_FILES, KEYS.down, KEYS.right], footer: 'esc back to files' },
  ])('esc in $name clears the message and steps back to the list', async ({ keys, footer }) => {
    const screen = await StatusScreen.open();
    await screen.h.press(KEYS.enter, ...keys);
    expect(screen.h.footerRow()).toContain(footer);
    await screen.showConfirmation();

    await screen.h.press(KEYS.esc);

    expect(screen.h.footerRow()).toContain('back to tabs');
    expect(screen.text()).toBe('');
  });
});

describe('esc in a message input', () => {
  it.each([
    { name: 'the dashboard prompt', before: [], open: 'm', footer: 'esc leave prompt' },
    { name: 'the Chat input', before: [KEYS.enter], open: 't', footer: 'esc leave input' },
    {
      name: 'the Files message input',
      before: [KEYS.enter, ...TO_FILES, KEYS.down],
      open: 'm',
      footer: 'esc leave input',
    },
  ])('esc in $name clears the message, leaves the input and keeps the draft', async ({ before, open, footer }) => {
    const screen = await StatusScreen.open();
    await screen.h.press(...before);
    await screen.showConfirmation();
    await screen.h.press(open);
    await screen.h.type('half a thought');
    expect(screen.h.footerRow()).toContain(footer);
    expect(screen.text()).toContain(CONFIRMATION);

    await screen.h.press(KEYS.esc);
    expect(screen.text()).toBe('');
    expect(screen.h.footerRow()).not.toContain(footer);

    await screen.h.press(open);
    expect(screen.h.footerRow()).toContain(footer);
    expect(screen.h.frame()).toContain('> half a thought');
  });
});

describe('a message nobody clears', () => {
  it.each([
    { kind: 'message', text: CONFIRMATION, show: (screen: StatusScreen) => screen.showConfirmation() },
    { kind: 'error', text: ERROR, show: (screen: StatusScreen) => screen.showError() },
  ])('keeps a $kind through polls and selection moves', async ({ text, show }) => {
    const screen = await StatusScreen.open({ pollMs: POLL_MS });
    await show(screen);

    await screen.h.waitForReload();
    await screen.h.waitForReload();
    await screen.h.waitForReload();
    await screen.h.press('j');

    expect(screen.h.selectedTaskId()).toBe('T-002');
    expect(screen.text()).toContain(text);
  });
});

describe('esc in a prompt that reports its own cancel', () => {
  it.each([
    {
      name: 'the approve prompt',
      status: 'awaiting_gate',
      key: 'a',
      asks: 'Approve plan',
      says: 'Approval cancelled.',
    },
    { name: 'the stage picker', status: 'paused', key: 'b', asks: 'Resume T-001 from:', says: 'Cancelled.' },
    { name: 'the reply line', status: 'awaiting_gate', key: 'r', asks: 'esc to cancel', says: 'Cancelled.' },
    {
      name: 'the new-task form',
      status: 'paused',
      key: 'n',
      asks: 'New task: type what it should do',
      says: 'New task cancelled.',
    },
  ] as const)('esc closes $name and shows what it cancelled', async ({ status, key, asks, says }) => {
    const screen = await StatusScreen.open({ statuses: [status] });
    await screen.showConfirmation();
    await screen.h.press(key);
    expect(screen.text()).toContain(asks);

    await screen.h.press(KEYS.esc);

    expect(screen.text()).toBe(says);
  });
});
