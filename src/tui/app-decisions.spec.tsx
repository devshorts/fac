import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { InboxEvent } from '../tasks/task-state.js';

import { taskView } from '../testing/fake-factory-app.js';
import { KEYS, TuiHarness, type TuiHarnessOptions } from '../testing/tui-harness.js';

const DECISIONS_FOOTER = 'up/down scroll  left/right task  esc close';
const POLL_MS = 20;
/** Where the wheel is turned: inside the overlay. */
const INSIDE = { x: 5, y: 4 };
/** The overlay shows four decisions and the position line; the dashboard shows only its list. */
const SHORT = { columns: 120, rows: 10 };
/** The Decisions card has room for a whole log entry on one row. */
const WIDE = { columns: 160, rows: 40 };

function stopAt(time: string): InboxEvent {
  return { type: 'stop', at: `2026-01-01T${time}:00.000Z` };
}

/** The TUI on T-001 and T-002, both waiting at the plan gate, with these inbox events; closed when the test ends. */
class DecisionsScreen {
  private constructor(readonly h: TuiHarness) {}

  static async open(
    events: Record<string, InboxEvent[]>,
    options: Pick<TuiHarnessOptions, 'appProps' | 'size'> = {}
  ): Promise<DecisionsScreen> {
    const views = ['T-001', 'T-002'].map(id => taskView(id, { status: 'awaiting_gate', stage: 'plan' }));
    const h = TuiHarness.create(views, options);

    onTestFinished(() => {
      h.dispose();
    });

    Object.entries(events).forEach(([taskId, inbox]) => h.app.inbox.set(taskId, inbox));
    await h.start();

    return new DecisionsScreen(h);
  }

  append(taskId: string, event: InboxEvent): void {
    this.h.app.inbox.set(taskId, [...this.h.app.inboxEvents(taskId), event]);
  }

  /** The text of the overlay's heading row. */
  heading(): string {
    return this.body()[0] ?? '';
  }

  /** The text of each row under the heading, blank rows left out. */
  rows(): string[] {
    return this.body()
      .slice(1)
      .filter(row => row !== '');
  }

  private body(): string[] {
    const frame = this.h.frame().split('\n');
    const bottom = frame.findIndex(row => row.startsWith('╰'));

    return frame.slice(1, bottom).map(row => row.slice(2, -1).trim());
  }
}

describe('TUI decisions overlay', () => {
  it('D lists the decisions of every task, newest first, and esc closes it', async () => {
    const screen = await DecisionsScreen.open({
      'T-001': [
        { type: 'approve', stage: 'plan', source: 'tui', at: '2026-01-01T09:00:00.000Z' },
        { type: 'pause', source: 'queue', reason: 'waits for T-012', at: '2026-01-01T11:00:00.000Z' },
      ],
      'T-002': [{ type: 'reply', stage: 'plan', source: 'cli', text: 'Use tabs.', at: '2026-01-01T10:00:00.000Z' }],
    });

    await screen.h.press('D');

    expect(screen.heading()).toBe('Decisions  all tasks, times in UTC');

    expect(screen.rows()).toEqual([
      '2026-01-01 11:00  T-001  -     pause    queue  waits for T-012',
      '2026-01-01 10:00  T-002  plan  reply    CLI    Use tabs.',
      '2026-01-01 09:00  T-001  plan  approve  TUI    -',
    ]);

    expect(screen.h.footerRow()).toBe(DECISIONS_FOOTER);

    await screen.h.press(KEYS.esc);

    expect(screen.h.frame()).not.toContain(DECISIONS_FOOTER);
    expect(screen.h.selectedTaskId()).toBe('T-001');
  });

  it('cuts a decision longer than the overlay at its width', async () => {
    const screen = await DecisionsScreen.open({
      'T-001': [{ type: 'reply', stage: 'plan', text: 'x'.repeat(200), at: '2026-01-01T09:00:00.000Z' }],
    });

    await screen.h.press('D');

    expect(screen.rows()).toHaveLength(1);
    expect(screen.rows()[0]).toHaveLength(96);

    const widths = screen.h
      .frame()
      .split('\n')
      .map(row => row.length);

    expect(Math.max(...widths)).toBe(100);
  });

  it('says so when no task has a decision', async () => {
    const screen = await DecisionsScreen.open({});

    await screen.h.press('D');

    expect(screen.rows()).toEqual(['No decisions yet.']);
  });

  it('ignores other keys while open', async () => {
    const screen = await DecisionsScreen.open({ 'T-001': [stopAt('09:00')] });

    await screen.h.press('D', 'q', 'n', 'x');

    expect(screen.h.footerRow()).toBe(DECISIONS_FOOTER);
  });
});

describe('TUI decisions overlay: filter', () => {
  const EVENTS = {
    'T-001': ['09:00', '09:10', '09:20', '09:30', '09:40'].map(stopAt),
    'T-002': ['10:00', '10:10', '10:20', '10:30', '10:40'].map(stopAt),
  };

  it('left and right cycle the filter through all tasks and each task, from the top', async () => {
    const screen = await DecisionsScreen.open(EVENTS, { size: SHORT });
    await screen.h.press('D', KEYS.down);
    expect(screen.rows()[0]).toContain('10:30');

    await screen.h.press(KEYS.right);
    expect(screen.heading()).toBe('Decisions  T-001, times in UTC');
    expect(screen.rows()[0]).toContain('09:40');

    await screen.h.press(KEYS.right);
    expect(screen.heading()).toBe('Decisions  T-002, times in UTC');
    expect(screen.rows()[0]).toContain('10:40');

    await screen.h.press(KEYS.right);
    expect(screen.heading()).toBe('Decisions  all tasks, times in UTC');
    expect(screen.rows()[0]).toContain('10:40');

    await screen.h.press(KEYS.left);
    expect(screen.heading()).toBe('Decisions  T-002, times in UTC');
  });

  it('opens on all tasks each time', async () => {
    const screen = await DecisionsScreen.open(EVENTS, { size: SHORT });

    await screen.h.press('D', KEYS.right, KEYS.esc, 'D');

    expect(screen.heading()).toBe('Decisions  all tasks, times in UTC');
  });

  it('returns to all tasks when the filtered task loses its decisions, and cycles on from there', async () => {
    const screen = await DecisionsScreen.open(EVENTS, { appProps: { pollMs: POLL_MS } });
    await screen.h.press('D', KEYS.left);
    expect(screen.heading()).toBe('Decisions  T-002, times in UTC');

    screen.h.app.inbox.delete('T-002');
    await screen.h.waitForReload();
    expect(screen.heading()).toBe('Decisions  all tasks, times in UTC');

    await screen.h.press(KEYS.right);
    expect(screen.heading()).toBe('Decisions  T-001, times in UTC');
  });
});

describe('TUI decisions overlay: scrolling', () => {
  const EIGHT = {
    'T-001': ['09:00', '09:10', '09:20', '09:30', '09:40', '09:50', '10:00', '10:10'].map(stopAt),
  };

  it('scrolls with the keys and the wheel and keeps the selected task', async () => {
    const screen = await DecisionsScreen.open(EIGHT, { size: SHORT });
    await screen.h.press(KEYS.down);
    expect(screen.h.selectedTaskId()).toBe('T-002');

    await screen.h.press('D');
    expect(screen.rows().at(-1)).toBe('lines 1-4 of 8');

    await screen.h.press(KEYS.down);
    expect(screen.rows().at(-1)).toBe('lines 2-5 of 8');

    await screen.h.wheel('down', INSIDE);
    expect(screen.rows().at(-1)).toBe('lines 5-8 of 8');

    await screen.h.press(KEYS.down, KEYS.up);
    expect(screen.rows().at(-1)).toBe('lines 4-7 of 8');

    await screen.h.press(KEYS.esc);
    expect(screen.h.selectedTaskId()).toBe('T-002');
  });

  it('stops the wheel at both ends', async () => {
    const screen = await DecisionsScreen.open(EIGHT, { size: SHORT });
    await screen.h.press('D');

    await screen.h.wheel('down', INSIDE);
    await screen.h.wheel('down', INSIDE);
    expect(screen.rows().at(-1)).toBe('lines 5-8 of 8');

    await screen.h.wheel('up', INSIDE);
    await screen.h.wheel('up', INSIDE);
    expect(screen.rows().at(-1)).toBe('lines 1-4 of 8');
  });
});

describe('a decision made while the TUI runs', () => {
  const AT = '2026-01-01T12:00:00.000Z';

  it('shows an approval sent from the task view in the card, then in the overlay', async () => {
    const screen = await DecisionsScreen.open({}, { size: WIDE });

    screen.h.app.approve.mockImplementation((taskId, source) => {
      screen.append(taskId, { type: 'approve', stage: 'plan', source, at: AT });

      return 'started';
    });

    await screen.h.press(KEYS.enter, 'a', 'y');
    expect(screen.h.frame()).toContain('+ 2026-01-01 12:00  plan  approve  TUI');

    await screen.h.press(KEYS.esc, 'D');
    expect(screen.rows()).toEqual(['2026-01-01 12:00  T-001  plan  approve  TUI  -']);
  });

  it('shows a reply sent from the task view in the card, then in the overlay', async () => {
    const screen = await DecisionsScreen.open({}, { size: WIDE });

    screen.h.app.reply.mockImplementation((taskId, text, source) => {
      screen.append(taskId, { type: 'reply', stage: 'plan', text, source, at: AT });

      return 'started';
    });

    await screen.h.press(KEYS.enter, 'r');
    await screen.h.type('Use tabs.');
    await screen.h.press(KEYS.enter);
    expect(screen.h.frame()).toContain('+ 2026-01-01 12:00  plan  reply  TUI  Use tabs.');

    await screen.h.press(KEYS.esc, 'D');
    expect(screen.rows()).toEqual(['2026-01-01 12:00  T-001  plan  reply  TUI  Use tabs.']);
  });

  it('shows a decision sent from elsewhere after the next poll of the open overlay', async () => {
    const screen = await DecisionsScreen.open({}, { appProps: { pollMs: POLL_MS } });
    await screen.h.press('D');

    screen.append('T-002', { type: 'pause', source: 'cli', reason: 'lunch', at: AT });
    await screen.h.waitForReload();

    expect(screen.rows()).toEqual(['2026-01-01 12:00  T-002  -  pause  CLI  lunch']);
  });
});

describe('reading the decisions', () => {
  it('happens only while the overlay is open', async () => {
    const screen = await DecisionsScreen.open({}, { appProps: { pollMs: POLL_MS } });
    const allDecisions = vi.spyOn(screen.h.app, 'allDecisions');
    await screen.h.waitForReload();
    expect(allDecisions).not.toHaveBeenCalled();

    await screen.h.press('D');
    expect(allDecisions).toHaveBeenCalled();

    await screen.h.press(KEYS.esc);
    allDecisions.mockClear();
    await screen.h.waitForReload();
    expect(allDecisions).not.toHaveBeenCalled();
  });
});

describe('the ? overlay', () => {
  it('lists D and the decisions keys', async () => {
    const screen = await DecisionsScreen.open({}, { size: { rows: 181 } });

    await screen.h.press('?');

    expect(screen.h.frame()).toMatch(/D\s+Show the decisions on every task, newest first/);
    expect(screen.h.frame()).toContain('In the decisions log');
    expect(screen.h.frame()).toMatch(/up\/k\s+Scroll the decisions up/);
    expect(screen.h.frame()).toMatch(/down\/j\s+Scroll the decisions down/);
    expect(screen.h.frame()).toMatch(/left\/h\s+Show the previous task's decisions; before the first, all tasks/);
    expect(screen.h.frame()).toMatch(/right\/l\s+Show the next task's decisions; after the last, all tasks/);
    expect(screen.h.frame()).toMatch(/esc\s+Close the decisions/);
  });
});
