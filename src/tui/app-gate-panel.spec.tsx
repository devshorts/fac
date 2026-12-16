import { describe, expect, it, onTestFinished } from 'vitest';

import type { FactoryConfig } from '../config/schema.js';
import type { TaskView } from '../engine/engine-contracts.js';
import type { GateQuestions } from '../tasks/gate-questions.js';
import type { TerminalSize } from './screen-layout.js';

import { WorkflowSchema } from '../config/schema.js';
import { taskView, tuiTestConfig } from '../testing/fake-factory-app.js';
import { FORMATS_QUESTION, GateFixture, STORE_QUESTION } from '../testing/gate-fixture.js';
import { KEYS, TuiHarness, type TuiHarnessOptions } from '../testing/tui-harness.js';
import { PALETTE } from '../views/palette.js';
import { gatePanelLines } from './gate-panel/gate-panel-lines.js';
import { dashboardLayout } from './screen-layout.js';
import { lineText } from './text/styled-text.js';

const SHORT: TerminalSize = { columns: 80, rows: 24 };
const WIDE: TerminalSize = { columns: 120, rows: 60 };
const BELOW = /v \d+ more below/;
const ABOVE = /\^ \d+ more above/;
const LIST_FOOTER = 'enter open';
const GATE_FOOTER = 'up/down move  esc back to list  ? help';
const POLL_MS = 20;

function configWithStage(name: string): FactoryConfig {
  const config = tuiTestConfig();
  const stage = { name, description: 'Weigh them', persona: 'planner', gate: 'human' };

  return { ...config, workflow: WorkflowSchema.parse({ stages: [stage] }) };
}

function atGate(id: string, gate: GateQuestions): TaskView {
  return taskView(id, { status: 'awaiting_gate', stage: gate.stage, gateQuestionCount: gate.questions.length });
}

/** The dashboard with T-001 at a gate and selected; closed when the test ends. */
class GateScreen {
  private constructor(
    readonly h: TuiHarness,
    private readonly size: TerminalSize
  ) {}

  static async open(
    gate: GateQuestions,
    options: TuiHarnessOptions & { others?: readonly TaskView[]; size?: TerminalSize } = {}
  ): Promise<GateScreen> {
    const { others = [], size = WIDE, ...harnessOptions } = options;
    const h = TuiHarness.create([atGate('T-001', gate), ...others], { ...harnessOptions, size });

    onTestFinished(() => {
      h.dispose();
    });

    h.writeTaskFile('T-001', 'gate.json', JSON.stringify(gate));
    await h.start();

    return new GateScreen(h, size);
  }

  /** Whether the detail pane's border is drawn in the colour of the pane with the keys. */
  detailFocused(): boolean {
    const { x, y } = dashboardLayout(this.size).detail;

    return this.h.styledFrame().styleAt(y, x).fg === PALETTE.cyan;
  }

  /** The text rows of the detail pane, without its border. */
  detailRows(): string[] {
    const { x, y, height } = dashboardLayout(this.size).detail;

    return this.h
      .frame()
      .split('\n')
      .slice(y + 1, y + height - 1)
      .map(row => row.slice(x + 2, -2).trimEnd());
  }

  /** Calls `move` until the sign for lines below is gone; returns each frame's pane rows. */
  async framesToTheEnd(move: () => Promise<void>): Promise<string[][]> {
    const frames = [this.detailRows()];

    for (let moves = 0; moves < 120 && BELOW.test(this.detailRows().at(-1) ?? ''); moves += 1) {
      await move();
      frames.push(this.detailRows());
    }

    return frames;
  }

  /** The label after the highlight's marker; undefined when none is in view. */
  highlighted(): string | undefined {
    return this.detailRows()
      .find(row => row.startsWith(' > '))
      ?.slice(3);
  }

  /** The gate panel's lines at the pane's width, each once. */
  panelTexts(gate: GateQuestions, focusKey?: string): string[] {
    const { detailWidth } = dashboardLayout(this.size);
    const { lines } = gatePanelLines({ gate, highlight: undefined, focusKey, width: detailWidth });

    return [...new Set(lines.map(line => lineText(line).trimEnd()))];
  }

  async wheelOverDetail(direction: 'down' | 'up'): Promise<void> {
    const { x, y } = dashboardLayout(this.size).detail;
    await this.h.wheel(direction, { x: x + 3, y: y + 2 });
  }
}

describe('gate questions on the dashboard', () => {
  it('shows every question without opening the task', async () => {
    const screen = await GateScreen.open(GateFixture.validGate('plan'));
    const rows = screen.detailRows();

    expect(rows).toContain('Pick the session store and the export formats.');
    expect(rows.indexOf(`1. ${STORE_QUESTION}`)).toBeGreaterThan(0);
    expect(rows.indexOf(`2. ${FORMATS_QUESTION}`)).toBeGreaterThan(rows.indexOf(`1. ${STORE_QUESTION}`));

    expect(rows).toEqual(
      expect.arrayContaining([
        '   pick one',
        '   pick any',
        '     Already runs in staging.',
        '   Postgres',
        '     One store for everything.',
        '     Opens in spreadsheets.',
        '   JSON',
        '     Keeps nested fields.',
      ])
    );

    expect(rows.filter(row => row === '   Other: your own answer')).toHaveLength(2);

    expect(rows.filter(row => row.includes('(Recommended)'))).toEqual([
      '   Redis (Recommended)',
      '   CSV (Recommended)',
    ]);
  });

  it('shows the question count on the row and links an https preview', async () => {
    const { h } = await GateScreen.open(GateFixture.fourByFour('plan'), { size: { columns: 120, rows: 130 } });

    expect(h.frame()).toContain('4 questions');
    expect(h.rawFrame()).toContain('\u001B]8;;https://example.com/boards/choice-3-1');
  });

  it('shows no sign when everything fits', async () => {
    const screen = await GateScreen.open(GateFixture.validGate('plan'));

    expect(screen.h.frame()).not.toMatch(BELOW);
    expect(screen.h.frame()).not.toMatch(ABOVE);
  });
});

describe('scrolling the gate questions', () => {
  it.each([SHORT, WIDE])('brings every line into view with the wheel at $columns x $rows', async size => {
    const gate = GateFixture.fourByFour('plan');
    const screen = await GateScreen.open(gate, { size });

    const frames = await screen.framesToTheEnd(() => screen.wheelOverDetail('down'));

    const seen = new Set(frames.flat());
    expect(screen.panelTexts(gate, 'right').filter(text => !seen.has(text))).toEqual([]);
    expect(frames[0]?.at(-1)).toMatch(/^v \d+ more below$/);
    expect(frames.at(-1)?.at(-1)).toMatch(/^\^ \d+ more above$/);
    expect(frames.length).toBeGreaterThan(1);
  });

  it.each([SHORT, WIDE])('brings every line into view with the keys at $columns x $rows', async size => {
    const gate = GateFixture.fourByFour('plan');
    const screen = await GateScreen.open(gate, { size });
    await screen.h.press(KEYS.right);

    const frames = await screen.framesToTheEnd(() => screen.h.press(KEYS.down));

    const seen = new Set(frames.flat().map(row => row.replace(/^ > (?=Choice|Other)/, '   ')));
    expect(screen.panelTexts(gate).filter(text => !seen.has(text))).toEqual([]);
    expect(frames[0]?.at(-1)).toMatch(/^v \d+ more below$/);
    expect(frames.at(-1)?.at(-1)).toMatch(/^\^ \d+ more above$/);
  });

  it('starts another task at its top', async () => {
    const gate = GateFixture.fourByFour('plan');
    const screen = await GateScreen.open(gate, { others: [taskView('T-002', { status: 'paused' })], size: SHORT });
    await screen.wheelOverDetail('down');
    expect(screen.h.frame()).toMatch(ABOVE);

    await screen.h.press('j', 'k');

    expect(screen.detailRows()[0]).toContain('Waiting at the plan gate');
  });

  it('shows the prompt below long questions when m is pressed', async () => {
    const screen = await GateScreen.open(GateFixture.fourByFour('plan'), { size: SHORT });

    await screen.h.press('m');
    await screen.h.type('pick');
    expect(screen.detailRows()).toContain('> pick');

    for (let turn = 0; turn < 30; turn += 1) {
      await screen.wheelOverDetail('up');
    }
    expect(screen.detailRows()).toContain('1. Which choice fits question 1?');
    expect(screen.detailRows()).not.toContain('> pick');

    await screen.h.press('y');
    expect(screen.detailRows()).toContain('> picky');
  });
});

describe('the keys of the gate questions', () => {
  it('keeps the keys in the list while the terminal is too short for the panel', async () => {
    const screen = await GateScreen.open(GateFixture.validGate('plan'));
    const { h } = screen;
    await h.press(KEYS.right);
    expect(h.footerRow().trim()).toBe(GATE_FOOTER);

    await h.resize({ columns: 120, rows: 23 });
    expect(h.footerRow()).toContain(LIST_FOOTER);

    await h.press(KEYS.right);
    expect(h.statusRow()).toContain('Make the terminal at least 24 rows tall to show the detail pane.');
    expect(h.footerRow()).toContain(LIST_FOOTER);
  });

  it('right focuses the panel and esc returns', async () => {
    const gate = GateFixture.validGate('plan');
    const screen = await GateScreen.open(gate, { others: [taskView('T-002', { status: 'paused' })] });
    const { h } = screen;
    expect(screen.detailRows()[0]).toBe('Waiting at the plan gate  right: focus the gate');
    expect(screen.detailFocused()).toBe(false);

    await h.press(KEYS.right);
    expect(screen.detailFocused()).toBe(true);
    expect(h.footerRow().trim()).toBe(GATE_FOOTER);
    expect(screen.detailRows()[0]).toBe('Waiting at the plan gate');
    expect(screen.detailRows()).toContain('> reply to the gate');
    expect(screen.highlighted()).toBe('Redis (Recommended)');

    await h.press(KEYS.down);
    expect(h.selectedTaskId()).toBe('T-001');
    expect(screen.highlighted()).toBe('Postgres');

    await h.press(KEYS.esc);
    expect(h.footerRow()).toContain(LIST_FOOTER);
    expect(screen.highlighted()).toBeUndefined();

    await h.press(KEYS.down);
    expect(h.selectedTaskId()).toBe('T-002');
  });

  it('keeps the highlight while the list has the keys', async () => {
    const screen = await GateScreen.open(GateFixture.validGate('plan'));

    await screen.h.press('l', 'j', 'j', 'j', 'h', KEYS.tab);

    expect(screen.highlighted()).toBe('CSV (Recommended)');
  });

  it('keeps the highlighted option in view', async () => {
    const screen = await GateScreen.open(GateFixture.fourByFour('plan'), { size: SHORT });

    const labels = [1, 2, 3, 4].flatMap(question => [
      `Choice ${question}.1 (Recommended)`,
      ...[2, 3, 4].map(option => `Choice ${question}.${option}`),
      'Other: your own answer',
    ]);

    await screen.h.press(KEYS.right);
    const seen = [screen.highlighted()];

    for (let presses = 1; presses < labels.length; presses += 1) {
      await screen.h.press(KEYS.down);
      seen.push(screen.highlighted());
    }

    expect(seen).toEqual(labels);
  });

  it('brings the highlighted option back after the wheel moves it out of view', async () => {
    const screen = await GateScreen.open(GateFixture.fourByFour('plan'), { size: SHORT });
    await screen.h.press(KEYS.right);
    await screen.framesToTheEnd(() => screen.wheelOverDetail('down'));
    expect(screen.highlighted()).toBeUndefined();

    await screen.h.press(KEYS.down);

    expect(screen.highlighted()).toBe('Choice 1.1 (Recommended)');
  });

  it('returns to the gate when the help closes', async () => {
    const screen = await GateScreen.open(GateFixture.validGate('plan'));

    await screen.h.press(KEYS.right, KEYS.down, '?');
    expect(screen.h.frame()).toContain('In the task list: gate questions');

    await screen.h.press(KEYS.esc);
    expect(screen.h.footerRow().trim()).toBe(GATE_FOOTER);
    expect(screen.highlighted()).toBe('Postgres');
  });

  it('says when the selected task has no gate to show', async () => {
    const h = TuiHarness.create([taskView('T-001', { status: 'running' })]);

    onTestFinished(() => {
      h.dispose();
    });

    await h.start();

    await h.press(KEYS.right);

    expect(h.statusRow()).toContain('T-001 has no gate questions to show.');
    expect(h.footerRow()).toContain(LIST_FOOTER);
  });

  it('shows a gate at any stage', async () => {
    const gate = GateFixture.validGate('weigh-options');
    const screen = await GateScreen.open(gate, { config: configWithStage('weigh-options') });
    expect(screen.detailRows()[0]).toContain('Waiting at the weigh-options gate');

    await screen.h.press(KEYS.right);

    expect(screen.highlighted()).toBe('Redis (Recommended)');
  });

  it('scrolls the summary of a gate with no questions', async () => {
    const summary = Array.from({ length: 20 }, (_, index) => `Point ${index + 1}.`).join('\n');
    const gate = { ...GateFixture.validGate('plan'), summary, questions: [] };
    const screen = await GateScreen.open(gate, { size: SHORT });
    expect(screen.detailRows()).not.toContain('Point 20.');

    await screen.h.press(KEYS.right);
    const frames = await screen.framesToTheEnd(() => screen.h.press(KEYS.down));

    expect(frames.flat()).toContain('Point 20.');
  });
});

describe('giving the keys back to the list', () => {
  it('gives the keys back and starts at the top when the questions change', async () => {
    const screen = await GateScreen.open(GateFixture.fourByFour('plan'), {
      size: SHORT,
      appProps: { pollMs: POLL_MS },
    });

    await screen.h.press(KEYS.right);
    await screen.framesToTheEnd(() => screen.h.press(KEYS.down));

    screen.h.writeTaskFile('T-001', 'gate.json', GateFixture.validGateFile('plan'));
    await screen.h.waitForReload();

    expect(screen.h.footerRow()).toContain(LIST_FOOTER);
    expect(screen.detailRows()).toContain(`1. ${STORE_QUESTION}`);
    expect(screen.h.frame()).not.toMatch(ABOVE);
  });

  it('keeps the keys when only the summary changes', async () => {
    const gate = GateFixture.validGate('plan');
    const screen = await GateScreen.open(gate, { appProps: { pollMs: POLL_MS } });
    await screen.h.press(KEYS.right, KEYS.down);

    screen.h.writeTaskFile('T-001', 'gate.json', JSON.stringify({ ...gate, summary: 'Boards are published.' }));
    await screen.h.waitFor(frame => frame.includes('Boards are published.'));

    expect(screen.h.footerRow().trim()).toBe(GATE_FOOTER);
    expect(screen.highlighted()).toBe('Postgres');
  });

  it('does not take the keys back when the same questions return', async () => {
    const gate = GateFixture.validGate('plan');
    const screen = await GateScreen.open(gate, { appProps: { pollMs: POLL_MS } });
    await screen.h.press(KEYS.right);

    screen.h.app.listTasks.mockReturnValue([taskView('T-001', { status: 'running', stage: 'plan' })]);
    await screen.h.waitFor(frame => !frame.includes('Waiting at the plan gate'));
    screen.h.app.listTasks.mockReturnValue([atGate('T-001', gate)]);
    await screen.h.waitFor(frame => frame.includes('Waiting at the plan gate'));

    expect(screen.h.footerRow()).toContain(LIST_FOOTER);
  });

  it.each([
    { name: 'another row', clicked: 'T-002' },
    { name: 'its own row', clicked: 'T-001' },
  ])('returns the keys to the list on a click on $name', async ({ clicked }) => {
    const gate = GateFixture.validGate('plan');
    const screen = await GateScreen.open(gate, { others: [taskView('T-002', { status: 'paused' })] });
    await screen.h.press(KEYS.right);

    await screen.h.click(screen.h.cellOf(clicked));

    expect(screen.h.selectedTaskId()).toBe(clicked);
    expect(screen.h.footerRow()).toContain(LIST_FOOTER);
  });
});
