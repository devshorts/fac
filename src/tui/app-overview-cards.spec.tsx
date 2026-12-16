import { describe, expect, it, onTestFinished } from 'vitest';

import type { InboxEvent, StageFailure } from '../tasks/task-state.js';
import type { KeyBindingSet } from './key-binding-set.js';
import type { TerminalSize } from './screen-layout.js';

import { agentRun, taskView } from '../testing/fake-factory-app.js';
import { KeybindingsFileFixture } from '../testing/keybindings-file-fixture.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';
import { PALETTE } from '../views/palette.js';
import { OVERVIEW_CARD_SPECS } from './task-view/overview-card-specs.js';

const TITLES = OVERVIEW_CARD_SPECS.map(({ title }) => title);
type CardTitle = (typeof TITLES)[number];

const PR_URL = 'https://github.com/acme/app/pull/7';
const CANVAS_URL = 'https://claude.ai/artifact/abc';
const PLAN_RUN = agentRun('r1', { stage: 'plan', persona: 'planner', startedAt: '2026-01-01T10:00:00.000Z' });
const POLL_MS = 20;

function numbered(count: number, word: string): string[] {
  return Array.from({ length: count }, (_, index) => `${word} ${String(index + 1).padStart(2, '0')}`);
}

const FAILURE = {
  stage: 'plan',
  reason: 'planner verdict FAIL',
  context: ['## Findings', ...numbered(60, '- finding')].join('\n'),
};

/** A task whose Sent back reason, Decisions and Brief hold more text than their cards show; closed when the test ends. */
class OverviewScreen {
  private constructor(readonly h: TuiHarness) {}

  static async open(
    options: {
      links?: boolean;
      events?: InboxEvent[];
      decisions?: readonly string[];
      size?: TerminalSize;
      keyBindings?: KeyBindingSet;
      pollMs?: number;
    } = {}
  ): Promise<OverviewScreen> {
    const { links = false, events = [], decisions = numbered(12, 'decision'), size, ...appProps } = options;

    const h = TuiHarness.create([taskView('T-001', { status: 'running', runs: [PLAN_RUN], lastFailure: FAILURE })], {
      appProps,
      size,
    });

    h.writeTaskFile('T-001', 'brief.md', numbered(120, 'brief').join(' '));
    const screen = new OverviewScreen(h);

    onTestFinished(() => {
      h.dispose();
    });

    h.app.inbox.set('T-001', events);
    screen.decide(decisions);
    if (links) {
      h.writeTaskFile('T-001', 'design.md', `Canvas: ${CANVAS_URL}`);
      h.writeTaskFile('T-001', 'review.md', `PR ${PR_URL}`);
    }

    await h.start();
    await h.press(KEYS.enter);

    return screen;
  }

  /** The text of each card, without its border. */
  bodies(): Record<CardTitle, string> {
    const rows = this.h.frame().split('\n');

    const body = (title: CardTitle): string => {
      const { x, y } = this.heading(title);
      const bottom = rows.findIndex((row, index) => index > y && row[x - 2] === '╰');
      const right = rows[bottom]?.indexOf('╯', x) ?? 0;

      return rows
        .slice(y + 1, bottom)
        .map(row => row.slice(x, right).trimEnd())
        .join('\n');
    };

    return Object.fromEntries(TITLES.map(title => [title, body(title)])) as Record<CardTitle, string>;
  }

  /** The cards whose text differs from `before`. */
  changedSince(before: Record<CardTitle, string>): CardTitle[] {
    const now = this.bodies();

    return TITLES.filter(title => now[title] !== before[title]);
  }

  decide(decisions: readonly string[]): void {
    this.h.writeTaskFile('T-001', 'decisions.md', decisions.map(text => `- ${text} (designer)\n`).join(''));
  }

  /** The cards drawn with a cyan border. */
  focusedCards(): CardTitle[] {
    const frame = this.h.styledFrame();

    return TITLES.filter(title => {
      const { x, y } = this.heading(title);

      return frame.styleAt(y, x - 2).fg === PALETTE.cyan;
    });
  }

  /** The cell of a card's heading. */
  heading(title: CardTitle): { x: number; y: number } {
    const rows = this.h.frame().split('\n');
    const y = rows.findIndex((row, index) => rows[index - 1]?.includes('╭') === true && row.includes(`│ ${title}`));

    return { x: (rows[y]?.indexOf(`│ ${title}`) ?? 0) + 2, y };
  }

  linkHighlighted(text: string): boolean {
    return this.h.styledFrame().styleOf(text)?.bg === PALETTE.cyan;
  }
}

describe('Overview card focus', () => {
  it.each([KEYS.down, 'j', KEYS.enter])('going in with %j focuses Stage times', async key => {
    const screen = await OverviewScreen.open();
    expect(screen.focusedCards()).toEqual([]);

    await screen.h.press(key);

    expect(screen.focusedCards()).toEqual(['Stage times']);
  });

  it('visits every card from Stage times and back, wrapping', async () => {
    const screen = await OverviewScreen.open();
    await screen.h.press(KEYS.down);
    const visited = [screen.focusedCards()];

    for (const key of [...TITLES.map(() => KEYS.tab), ...TITLES.map(() => KEYS.shiftTab)]) {
      await screen.h.press(key);
      visited.push(screen.focusedCards());
    }

    const around = [...TITLES, 'Stage times'];
    expect(visited).toEqual([...around, ...around.toReversed().slice(1)].map(title => [title]));
  });

  it('has no Live chat card', async () => {
    const screen = await OverviewScreen.open();

    expect(screen.h.frame()).not.toContain('Live chat');
  });

  it('a click focuses the card under the pointer, from the tab bar and from another card', async () => {
    const screen = await OverviewScreen.open();

    for (const title of ['Decisions', 'Brief', 'Sent back reason', 'Links'] as const) {
      await screen.h.click(screen.heading(title));
      expect(screen.focusedCards()).toEqual([title]);
    }
  });

  it('esc focuses the tab bar from any card, and going in again starts at Stage times', async () => {
    const screen = await OverviewScreen.open();
    await screen.h.press(KEYS.down, KEYS.tab, KEYS.tab, KEYS.esc);
    expect(screen.focusedCards()).toEqual([]);
    expect(screen.h.tabCue()).toBe('tabs');

    await screen.h.press(KEYS.down);

    expect(screen.focusedCards()).toEqual(['Stage times']);
  });

  it('names the card keys in the footer', async () => {
    const screen = await OverviewScreen.open();

    await screen.h.press(KEYS.down);

    expect(screen.h.footerRow()).toBe('tab/shift+tab card  up/down scroll  esc back to tabs  c copy  o open');
  });

  it('moves with the keys keybindings.yml sets under overview', async () => {
    const fixture = KeybindingsFileFixture.with('overview:\n  next-card: [n]\n  prev-card: [N]\n');

    onTestFinished(() => {
      fixture.dispose();
    });

    const screen = await OverviewScreen.open({ keyBindings: fixture.keybindings.load() });

    await screen.h.press(KEYS.down, KEYS.tab);
    expect(screen.focusedCards()).toEqual(['Stage times']);

    await screen.h.press('n');
    expect(screen.focusedCards()).toEqual(['Sent back reason']);

    await screen.h.press('N');
    expect(screen.focusedCards()).toEqual(['Stage times']);
  });
});

describe('Overview card scrolling', () => {
  it.each([
    { title: 'Sent back reason', tabs: 1, away: KEYS.down, back: KEYS.up },
    { title: 'Decisions', tabs: 5, away: KEYS.up, back: KEYS.down },
    { title: 'Brief', tabs: 6, away: 'j', back: 'k' },
  ] as const)('up and down scroll $title alone', async ({ title, tabs, away, back }) => {
    const screen = await OverviewScreen.open();
    await screen.h.press(KEYS.down, ...Array.from({ length: tabs }, () => KEYS.tab));
    const before = screen.bodies();

    await screen.h.press(away);
    expect(screen.changedSince(before)).toEqual([title]);

    await screen.h.press(back);
    expect(screen.changedSince(before)).toEqual([]);
  });

  it('up at the top of Stage times, and left and right, leave the card and the focus', async () => {
    const screen = await OverviewScreen.open();
    await screen.h.press(KEYS.down);
    const before = screen.bodies();

    await screen.h.press(KEYS.up, KEYS.left, KEYS.right);

    expect(screen.changedSince(before)).toEqual([]);
    expect(screen.focusedCards()).toEqual(['Stage times']);
    expect(screen.h.activeTab()).toBe('Overview');
  });

  it('the wheel scrolls the card under the pointer and leaves the focus', async () => {
    const screen = await OverviewScreen.open();
    await screen.h.press(KEYS.down);
    const before = screen.bodies();

    await screen.h.wheel('up', screen.heading('Decisions'));

    expect(screen.changedSince(before)).toEqual(['Decisions']);
    expect(screen.bodies().Decisions).toContain('decision 09');
    expect(screen.bodies().Decisions).not.toContain('decision 10');
    expect(screen.focusedCards()).toEqual(['Stage times']);
  });
});

describe('the Decisions card', () => {
  const EVENTS: InboxEvent[] = [
    {
      type: 'reply',
      stage: 'plan',
      source: 'skill',
      text: 'Answers...',
      answers: [{ id: 'store', question: 'Which store?', choices: ['Redis', 'SQLite'] }],
      at: '2026-01-01T09:00:00.000Z',
    },
    { type: 'reply', stage: 'plan', source: 'cli', text: 'Use tabs.\nNot a modal.', at: '2026-01-01T09:10:00.000Z' },
    { type: 'approve', stage: 'plan', source: 'tui', at: '2026-01-01T09:20:00.000Z' },
    { type: 'pause', source: 'queue', reason: 'waits for T-012', at: '2026-01-01T09:30:00.000Z' },
    { type: 'stop', at: '2026-01-01T09:40:00.000Z' },
    { type: 'cancel', source: 'cli', reason: 'dup of T-010', at: '2026-01-01T09:50:00.000Z' },
    { type: 'resume', from: 'plan', at: '2026-01-01T10:00:00.000Z' },
  ];

  it('lists every kind of decision, oldest first', async () => {
    const screen = await OverviewScreen.open({ events: EVENTS, decisions: [], size: { columns: 220, rows: 60 } });

    expect(screen.bodies().Decisions.split('\n')).toEqual([
      '+ 2026-01-01 09:00  plan  answer  Claude session  Which store? -> Redis, SQLite',
      '+ 2026-01-01 09:10  plan  reply  CLI  Use tabs.',
      '+ 2026-01-01 09:20  plan  approve  TUI',
      '+ 2026-01-01 09:30  pause  queue  waits for T-012',
      '+ 2026-01-01 09:40  stop',
      '+ 2026-01-01 09:50  cancel  CLI  dup of T-010',
      '+ 2026-01-01 10:00  resume  from plan',
    ]);
  });
});

describe('new lines in Decisions', () => {
  const ADDED = 'decision 13';
  const TO_DECISIONS = [KEYS.down, ...Array.from({ length: 5 }, () => KEYS.tab)];

  it('show again once keys scroll the card back down', async () => {
    const screen = await OverviewScreen.open({ pollMs: POLL_MS });
    await screen.h.press(...TO_DECISIONS, KEYS.up, KEYS.up, KEYS.down, KEYS.down);

    screen.decide(numbered(13, 'decision'));
    await screen.h.waitForReload();

    expect(screen.bodies().Decisions).toContain(ADDED);
  });

  it('show again once the wheel scrolls the card back down', async () => {
    const screen = await OverviewScreen.open({ pollMs: POLL_MS });
    await screen.h.wheel('up', screen.heading('Decisions'));
    await screen.h.wheel('down', screen.heading('Decisions'));

    screen.decide(numbered(13, 'decision'));
    await screen.h.waitForReload();

    expect(screen.bodies().Decisions).toContain(ADDED);
  });

  it('leave a card that was scrolled up where it is', async () => {
    const screen = await OverviewScreen.open({ pollMs: POLL_MS });
    await screen.h.press(...TO_DECISIONS, KEYS.up);
    const before = screen.bodies();

    screen.decide(numbered(13, 'decision'));
    await screen.h.waitForReload();

    expect(screen.changedSince(before)).toEqual([]);
  });
});

const TO_LINKS = [KEYS.down, ...Array.from({ length: 4 }, () => KEYS.tab)];

describe('links in Links', () => {
  it('up and down move the highlight, which only shows while Links has the focus', async () => {
    const screen = await OverviewScreen.open({ links: true });
    await screen.h.press(KEYS.down);
    expect(screen.linkHighlighted('#7')).toBe(false);

    await screen.h.press(...TO_LINKS.slice(1), KEYS.up);
    expect(screen.linkHighlighted('#7')).toBe(true);

    await screen.h.press(KEYS.down, KEYS.down);
    expect(screen.linkHighlighted('#7')).toBe(false);
    expect(screen.linkHighlighted('Canvas')).toBe(true);

    await screen.h.press(KEYS.tab);
    expect(screen.linkHighlighted('Canvas')).toBe(false);
  });

  it('o and c act on the link in Links and on the agent session in another card', async () => {
    const screen = await OverviewScreen.open({ links: true });

    await screen.h.press(KEYS.down, 'o', 'c');
    expect(screen.h.opened).toEqual([]);
    expect(screen.h.copied).not.toContain(PR_URL);

    await screen.h.press(...TO_LINKS.slice(1), 'o', 'c');
    expect(screen.h.opened).toEqual([PR_URL]);
    expect(screen.h.copied.at(-1)).toBe(PR_URL);
  });

  it('a click on a later row of a wrapped link opens it, selects it and focuses Links', async () => {
    const screen = await OverviewScreen.open({ links: true });
    const rows = screen.h.frame().split('\n');
    const y = rows.findIndex(row => row.includes('https://claude.ai'));
    const x = rows[y]?.indexOf('https://claude.ai') ?? 0;

    await screen.h.click({ x, y });

    expect(screen.h.opened).toEqual([CANVAS_URL]);
    expect(screen.focusedCards()).toEqual(['Links']);
    expect(screen.linkHighlighted('Canvas')).toBe(true);
  });
});

describe('what the cards say', () => {
  it('shows what runs now, why the task went back, the cost and the lead of the brief', async () => {
    const screen = await OverviewScreen.open();
    const { Now, Brief, 'Sent back reason': sentBack } = screen.bodies();

    expect(Now).toMatch(/^planner +2h00m\nnext +synthesize$/m);
    expect(sentBack).toMatch(/^plan: planner verdict FAIL\n- finding 01\n/);
    expect(Brief).toMatch(/^brief 01 brief 02/);
    expect(screen.h.frame()).toContain('Links  cost -');
    expect(screen.h.frame()).toMatch(/Sent back reason {2}\d+ more lines/);
  });
});

describe('a task that was not sent back', () => {
  const REASON_LINE = 'Sent back reason: --';

  async function openTask(size: TerminalSize, lastFailure?: StageFailure): Promise<TuiHarness> {
    const h = TuiHarness.create([taskView('T-001', { status: 'running', runs: [PLAN_RUN], lastFailure })], { size });

    onTestFinished(() => {
      h.dispose();
    });

    await h.start();
    await h.press(KEYS.enter);

    return h;
  }

  function bottomOfStageTimes(h: TuiHarness): number {
    return h
      .frame()
      .split('\n')
      .findIndex(row => row.startsWith('╰'));
  }

  it('says so on one line without a border, and gives the rows to Stage times at 120x40', async () => {
    const size = { columns: 120, rows: 40 };
    const sentBack = await openTask(size, FAILURE);
    const h = await openTask(size);

    expect(h.frame()).toMatch(/^ {2}Sent back reason: -- +╰/m);
    expect(h.frame()).not.toContain('has not been sent back');
    expect(bottomOfStageTimes(h)).toBeGreaterThan(bottomOfStageTimes(sentBack));
    expect(h.cellOf(REASON_LINE).y).toBe(bottomOfStageTimes(h) + 1);
  });

  it('marks the line while it has the focus and moves on to the next card', async () => {
    const h = await openTask({ columns: 120, rows: 40 });
    const tone = () => h.styledFrame().styleOf('Sent back reason')?.fg;
    const unfocused = tone();

    await h.press(KEYS.down, KEYS.tab);
    expect(unfocused).not.toBe(PALETTE.cyan);
    expect(tone()).toBe(PALETTE.cyan);

    await h.press(KEYS.down, KEYS.tab);
    expect(tone()).toBe(unfocused);
    expect(h.frame()).toContain(REASON_LINE);
  });

  it('focuses the line on a click', async () => {
    const h = await openTask({ columns: 120, rows: 40 });

    await h.click(h.cellOf(REASON_LINE));

    expect(h.styledFrame().styleOf('Sent back reason')?.fg).toBe(PALETTE.cyan);
  });

  it('shares the first page with Stage times and Now at 80x24', async () => {
    const h = await openTask({ columns: 80, rows: 24 });

    expect(h.frame()).toContain(REASON_LINE);
    expect(h.frame()).toContain('4 more cards: Changes, Links, Decisions, Brief');
    expect(h.frame().split('\n')).toHaveLength(24);
  });
});
