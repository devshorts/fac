import { describe, expect, it, onTestFinished } from 'vitest';

import type { KeyBindingSet } from './key-binding-set.js';

import { agentRun, taskView } from '../testing/fake-factory-app.js';
import { KeybindingsFileFixture } from '../testing/keybindings-file-fixture.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';
import { PALETTE } from '../views/palette.js';

const TITLES = ['Brief', 'Artifacts', 'Decisions', 'Live chat'] as const;
type CardTitle = (typeof TITLES)[number];

const PR_URL = 'https://github.com/acme/app/pull/7';
const CANVAS_URL = 'https://claude.ai/artifact/abc';
const PLAN_RUN = agentRun('r1', { stage: 'plan', persona: 'planner', startedAt: '2026-01-01T10:00:00.000Z' });
const POLL_MS = 20;

function numbered(count: number, word: string): string[] {
  return Array.from({ length: count }, (_, index) => `${word} ${String(index + 1).padStart(2, '0')}`);
}

/** A task whose Brief, Decisions and Live chat hold more text than their cards show; closed when the test ends. */
class OverviewScreen {
  private constructor(readonly h: TuiHarness) {}

  static async open(
    options: { links?: boolean; keyBindings?: KeyBindingSet; pollMs?: number } = {}
  ): Promise<OverviewScreen> {
    const { links = false, ...harnessOptions } = options;
    const h = TuiHarness.create([taskView('T-001', { status: 'running', runs: [PLAN_RUN] })], harnessOptions);
    h.writeTaskFile('T-001', 'brief.md', numbered(30, 'brief').join('\n\n'));
    const screen = new OverviewScreen(h);

    onTestFinished(() => {
      h.dispose();
    });

    screen.decide(numbered(12, 'decision'));
    screen.say(numbered(60, 'turn'));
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

    return {
      Brief: body('Brief'),
      Artifacts: body('Artifacts'),
      Decisions: body('Decisions'),
      'Live chat': body('Live chat'),
    };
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

  say(turns: readonly string[]): void {
    this.h.writeRunLog('T-001', PLAN_RUN, turns);
  }
}

describe('Overview card focus', () => {
  it.each([KEYS.down, 'j', KEYS.enter])('going in with %j focuses Brief', async key => {
    const screen = await OverviewScreen.open();
    expect(screen.focusedCards()).toEqual([]);

    await screen.h.press(key);

    expect(screen.focusedCards()).toEqual(['Brief']);
  });

  it('tab visits the cards in order and shift+tab in reverse, both wrapping', async () => {
    const screen = await OverviewScreen.open();
    await screen.h.press(KEYS.down);

    for (const title of ['Artifacts', 'Decisions', 'Live chat', 'Brief'] as const) {
      await screen.h.press(KEYS.tab);
      expect(screen.focusedCards()).toEqual([title]);
    }

    for (const title of ['Live chat', 'Decisions', 'Artifacts', 'Brief'] as const) {
      await screen.h.press(KEYS.shiftTab);
      expect(screen.focusedCards()).toEqual([title]);
    }
  });

  it('a click focuses the card under the pointer, from the tab bar and from another card', async () => {
    const screen = await OverviewScreen.open();

    for (const title of ['Decisions', 'Brief', 'Live chat', 'Artifacts'] as const) {
      await screen.h.click(screen.heading(title));
      expect(screen.focusedCards()).toEqual([title]);
    }
  });

  it('esc focuses the tab bar from any card, and going in again starts at Brief', async () => {
    const screen = await OverviewScreen.open();
    await screen.h.press(KEYS.down, KEYS.tab, KEYS.tab, KEYS.esc);
    expect(screen.focusedCards()).toEqual([]);
    expect(screen.h.tabCue()).toBe('tabs');

    await screen.h.press(KEYS.down);

    expect(screen.focusedCards()).toEqual(['Brief']);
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
    expect(screen.focusedCards()).toEqual(['Brief']);

    await screen.h.press('n');
    expect(screen.focusedCards()).toEqual(['Artifacts']);

    await screen.h.press('N');
    expect(screen.focusedCards()).toEqual(['Brief']);
  });
});

describe('Overview card scrolling', () => {
  it.each([
    { title: 'Brief', tabs: 0, away: 'j', back: 'k' },
    { title: 'Decisions', tabs: 2, away: KEYS.up, back: KEYS.down },
    { title: 'Live chat', tabs: 3, away: KEYS.up, back: KEYS.down },
  ] as const)('up and down scroll $title alone', async ({ title, tabs, away, back }) => {
    const screen = await OverviewScreen.open();
    await screen.h.press(KEYS.down, ...Array.from({ length: tabs }, () => KEYS.tab));
    const before = screen.bodies();

    await screen.h.press(away);
    expect(screen.changedSince(before)).toEqual([title]);

    await screen.h.press(back);
    expect(screen.changedSince(before)).toEqual([]);
  });

  it('up at the top of Brief, and left and right, leave the card and the focus', async () => {
    const screen = await OverviewScreen.open();
    await screen.h.press(KEYS.down);
    const before = screen.bodies();

    await screen.h.press(KEYS.up, KEYS.left, KEYS.right);

    expect(screen.changedSince(before)).toEqual([]);
    expect(screen.focusedCards()).toEqual(['Brief']);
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
    expect(screen.focusedCards()).toEqual(['Brief']);
  });
});

describe('new lines on Overview', () => {
  const ADDED = { Decisions: 'decision 13', 'Live chat': 'turn 61' } as const;

  function addLines(screen: OverviewScreen): void {
    screen.decide(numbered(13, 'decision'));
    screen.say([ADDED['Live chat']]);
  }

  it.each([
    { title: 'Decisions', tabs: 2 },
    { title: 'Live chat', tabs: 3 },
  ] as const)('$title shows them again once keys scroll it back down', async ({ title, tabs }) => {
    const screen = await OverviewScreen.open({ pollMs: POLL_MS });
    await screen.h.press(KEYS.down, ...Array.from({ length: tabs }, () => KEYS.tab), KEYS.up, KEYS.up);
    await screen.h.press(KEYS.down, KEYS.down);

    addLines(screen);
    await screen.h.waitForReload();

    expect(screen.bodies()[title]).toContain(ADDED[title]);
  });

  it.each(['Decisions', 'Live chat'] as const)(
    '%s shows them again once the wheel scrolls it back down',
    async title => {
      const screen = await OverviewScreen.open({ pollMs: POLL_MS });
      await screen.h.wheel('up', screen.heading(title));
      await screen.h.wheel('down', screen.heading(title));

      addLines(screen);
      await screen.h.waitForReload();

      expect(screen.bodies()[title]).toContain(ADDED[title]);
    }
  );

  it('a card scrolled up stays where it is', async () => {
    const screen = await OverviewScreen.open({ pollMs: POLL_MS });
    await screen.h.press(KEYS.down, KEYS.tab, KEYS.tab, KEYS.up, KEYS.tab, KEYS.up);
    const before = screen.bodies();

    addLines(screen);
    await screen.h.waitForReload();

    expect(screen.changedSince(before)).toEqual([]);
  });
});

describe('Artifacts links', () => {
  it('up and down move the highlight, which only shows while Artifacts has the focus', async () => {
    const screen = await OverviewScreen.open({ links: true });
    await screen.h.press(KEYS.down);
    expect(screen.linkHighlighted('#7')).toBe(false);

    await screen.h.press(KEYS.tab, KEYS.up);
    expect(screen.linkHighlighted('#7')).toBe(true);

    await screen.h.press(KEYS.down, KEYS.down);
    expect(screen.linkHighlighted('#7')).toBe(false);
    expect(screen.linkHighlighted('Canvas')).toBe(true);

    await screen.h.press(KEYS.tab);
    expect(screen.linkHighlighted('Canvas')).toBe(false);
  });

  it('o and c act on the link in Artifacts and on the agent session in another card', async () => {
    const screen = await OverviewScreen.open({ links: true });

    await screen.h.press(KEYS.down, 'o', 'c');
    expect(screen.h.opened).toEqual([]);
    expect(screen.h.copied).not.toContain(PR_URL);

    await screen.h.press(KEYS.tab, 'o', 'c');
    expect(screen.h.opened).toEqual([PR_URL]);
    expect(screen.h.copied.at(-1)).toBe(PR_URL);
  });

  it('a click on a later row of a wrapped link opens it, selects it and focuses Artifacts', async () => {
    const screen = await OverviewScreen.open({ links: true });
    const rows = screen.h.frame().split('\n');
    const y = rows.findIndex(row => row.includes('https://claude.ai'));
    const x = rows[y]?.indexOf('https://claude.ai') ?? 0;

    await screen.h.click({ x, y });

    expect(screen.h.opened).toEqual([CANVAS_URL]);
    expect(screen.focusedCards()).toEqual(['Artifacts']);
    expect(screen.linkHighlighted('Canvas')).toBe(true);
  });
});
