import { describe, expect, it, onTestFinished } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';
import type { GateQuestions } from '../tasks/gate-questions.js';
import type { TerminalSize } from './screen-layout.js';

import { taskView } from '../testing/fake-factory-app.js';
import { FORMATS_QUESTION, GateFixture, STORE_QUESTION } from '../testing/gate-fixture.js';
import { TuiHarness, type TuiHarnessOptions } from '../testing/tui-harness.js';
import { gatePanelLines } from './gate-panel/gate-panel-lines.js';
import { dashboardLayout } from './screen-layout.js';
import { lineText } from './text/styled-text.js';

const SHORT: TerminalSize = { columns: 80, rows: 24 };
const WIDE: TerminalSize = { columns: 120, rows: 40 };
const BELOW = /v \d+ more below/;
const ABOVE = /\^ \d+ more above/;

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

  /** The gate panel's lines at the pane's width, each once. */
  panelTexts(gate: GateQuestions): string[] {
    const { detailWidth } = dashboardLayout(this.size);
    const { lines } = gatePanelLines({ gate, highlight: undefined, focusKey: undefined, width: detailWidth });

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
    const { h } = await GateScreen.open(GateFixture.fourByFour('plan'), { size: { columns: 120, rows: 80 } });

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
    expect(screen.panelTexts(gate).filter(text => !seen.has(text))).toEqual([]);
    expect(frames[0]?.at(-1)).toMatch(/^v \d+ more below$/);
    expect(frames.at(-1)?.at(-1)).toMatch(/^\^ \d+ more above$/);
    expect(frames.length).toBeGreaterThan(1);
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
