import { describe, expect, it, onTestFinished } from 'vitest';

import { stringContaining } from '../testing/asymmetric-matchers.js';
import { changedFile, changedHunk, sampleChangeSet } from '../testing/changed-file-fixtures.js';
import { agentRun, taskView } from '../testing/fake-factory-app.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';
import { PALETTE } from '../views/palette.js';

const SIZE = { columns: 80, rows: 24 };
const BACKSPACE = '\u007F';
const MARK_COLUMNS = 2;
const LAUNCH_STATUS = 'Started T-009 from the queue.';

interface GrowingInput {
  readonly name: string;
  /** From the task list to the focused input of the selected task. */
  readonly open: readonly string[];
  /** From the focused input back to the task list. */
  readonly leave: readonly string[];
  /** Key sequences that leave the input and come back to it, through another tab where it has one and through help. */
  readonly detours: readonly (readonly string[])[];
  /** Screen column of the input's mark. */
  readonly markColumn: number;
  /** Text rows of a draft past the limit. */
  readonly limit: number;
  /** Text of the pane that gives up its rows: its newest or first line. */
  readonly keeps: string;
}

const CHAT: GrowingInput = {
  name: 'Chat',
  open: [KEYS.enter, 'l', KEYS.down],
  leave: [KEYS.esc, KEYS.esc],
  detours: [
    [KEYS.esc, KEYS.right, KEYS.left, KEYS.down],
    [KEYS.esc, '?', KEYS.esc, KEYS.down],
  ],
  markColumn: 4,
  limit: 8,
  keeps: 'turn 40',
};

const FILES: GrowingInput = {
  name: 'Files',
  open: [KEYS.enter, 'l', 'l', 'l', 'l', KEYS.down, 'm'],
  leave: [KEYS.esc, KEYS.esc, KEYS.esc],
  detours: [
    [KEYS.esc, KEYS.esc, KEYS.left, KEYS.right, KEYS.down, 'm'],
    [KEYS.esc, '?', KEYS.esc, 'm'],
  ],
  markColumn: 2,
  limit: 4,
  keeps: '@@ -1,0 +1,30 @@',
};

const PROMPT: GrowingInput = {
  name: 'the dashboard prompt',
  open: ['m'],
  leave: [KEYS.esc],
  detours: [[KEYS.esc, '?', KEYS.esc, 'm']],
  markColumn: 2,
  limit: 5,
  keeps: 'changes',
};

const INPUTS = [CHAT, FILES, PROMPT];

/** `count` distinct words of six characters each. */
function words(count: number): string {
  return Array.from({ length: count }, (_, index) => `w${String(index + 1).padStart(5, '0')}`).join(' ');
}

/** A running T-001 with a long chat and a 30-line diff, its input open at 80x24; closed when the test ends. */
class InputScreen {
  private constructor(
    readonly h: TuiHarness,
    private readonly input: GrowingInput
  ) {}

  static async open(input: GrowingInput): Promise<InputScreen> {
    const run = agentRun('r1', { stage: 'plan', persona: 'planner', startedAt: '2026-01-01T10:00:00.000Z' });

    const h = TuiHarness.create(
      [taskView('T-001', { status: 'running', runs: [run] }), taskView('T-002', { status: 'running' })],
      {
        size: SIZE,
        appProps: { startedFromQueue: ['T-009'] },
      }
    );

    onTestFinished(() => {
      h.dispose();
    });

    h.writeRunLog(
      'T-001',
      run,
      Array.from({ length: 40 }, (_, index) => `turn ${index + 1}`)
    );

    const lines = Array.from({ length: 30 }, (_, index) => `+added ${index}`);

    h.app.changeSet.mockResolvedValue(
      sampleChangeSet([changedFile('a.ts', { hunks: [changedHunk({ start: 1, lines })] })])
    );

    await h.start();
    await h.press(...input.open);

    return new InputScreen(h, input);
  }

  /** The cell drawn as the cursor: the last lone cyan-filled cell, so not a filled tab or task row. */
  cursor(): { row: number; column: number } {
    const frame = this.h.styledFrame();
    const isFilled = (row: number, column: number) => frame.styleAt(row, column).bg === PALETTE.cyan;

    const cells = frame.rows.flatMap((text, row) =>
      Array.from(text, (_, column) => ({ row, column })).filter(
        ({ column }) => isFilled(row, column) && !isFilled(row, column - 1) && !isFilled(row, column + 1)
      )
    );

    const cell = cells.at(-1);
    if (cell === undefined) {
      throw new Error(`no cursor in the frame:\n${this.h.frame()}`);
    }

    return cell;
  }

  /** The input's rows from the one with its mark to the cursor's, without borders; the first two columns are the mark's. */
  rows(): string[] {
    const { markColumn } = this.input;
    const frame = this.h.styledFrame();
    const { row: last } = this.cursor();

    const first = frame.rows.findLastIndex(
      (text, row) =>
        row <= last && /^[>^] /.test(text.slice(markColumn)) && frame.styleAt(row, markColumn).fg === PALETTE.cyan
    );

    return frame.rows.slice(first, last + 1).map(text => text.slice(markColumn).replace(/[ │]+$/, ''));
  }

  /** The draft as the rows show it. */
  shownText(): string {
    return this.rows()
      .map(row => row.slice(MARK_COLUMNS))
      .join(' ');
  }
}

describe.each(INPUTS)('$name input', input => {
  it('grows with a long draft and shows all of it', async () => {
    const screen = await InputScreen.open(input);
    await screen.h.press('w');
    expect(screen.rows()).toEqual(['> w']);
    await screen.h.press(BACKSPACE, words(25));

    expect(screen.rows()).toHaveLength(3);
    expect(screen.shownText()).toBe(words(25));
    expect(screen.h.frame().split('\n')).toHaveLength(SIZE.rows);
  });

  it('gives the rows back when the draft is shortened', async () => {
    const screen = await InputScreen.open(input);
    await screen.h.press('w00001');
    const before = screen.h.frame();

    const rest = words(25).slice('w00001'.length);
    await screen.h.press(rest);
    expect(screen.h.frame()).not.toBe(before);
    await screen.h.press(BACKSPACE.repeat(rest.length));

    expect(screen.h.frame()).toBe(before);
  });

  it('sends the whole draft once and gives the rows back', async () => {
    const screen = await InputScreen.open(input);
    const before = screen.h.frame().split('\n');
    await screen.h.press(words(300), KEYS.enter);

    expect(screen.h.app.say).toHaveBeenCalledTimes(1);
    expect(screen.h.app.say).toHaveBeenCalledWith('T-001', stringContaining(words(300)));

    const boxes = (rows: readonly string[]) => rows.map(row => /[╭╰]/.test(row));
    expect(boxes(screen.h.frame().split('\n'))).toEqual(boxes(before));
    expect(screen.h.frame()).not.toContain('^ w');
  });

  it('keeps the screen whole under a very long draft', async () => {
    const screen = await InputScreen.open(input);
    await screen.h.press(words(300));

    expect(screen.h.frame().split('\n')).toHaveLength(SIZE.rows);
    expect(screen.h.statusRow()).toContain(LAUNCH_STATUS);
    expect(screen.h.footerRow()).toContain('enter send');
    expect(screen.h.frame()).toContain(input.keeps);

    const rows = screen.rows();
    expect(rows).toHaveLength(input.limit);
    expect(rows[0]).toMatch(/^\^ w/);
    expect(rows.slice(1).every(row => row.startsWith('  w'))).toBe(true);
    expect(rows.at(-1)).toMatch(/w00300$/);

    const { row, column } = screen.cursor();
    expect(screen.h.frame().split('\n')[row]?.slice(0, column)).toMatch(/w00300$/);
  });

  it('keeps a wrapped draft', async () => {
    const screen = await InputScreen.open(input);
    await screen.h.press(words(25));
    const rows = screen.rows();
    expect(rows).toHaveLength(3);

    for (const detour of input.detours) {
      await screen.h.press(...detour);
      expect(screen.rows()).toEqual(rows);
    }

    await screen.h.press(...input.leave, 'j', ...input.open);
    expect(screen.rows()).toHaveLength(1);
    expect(screen.h.frame()).not.toContain('w00001');

    await screen.h.press(...input.leave, 'k', ...input.open);
    expect(screen.rows()).toEqual(rows);
  });
});

describe('Chat input after a resize', () => {
  it('wraps the draft again at the new width', async () => {
    const screen = await InputScreen.open(CHAT);
    await screen.h.press(words(25));
    expect(screen.rows()).toHaveLength(3);

    await screen.h.resize({ columns: 120, rows: 24 });

    expect(screen.rows()).toHaveLength(2);
    expect(screen.shownText()).toBe(words(25));
  });
});
