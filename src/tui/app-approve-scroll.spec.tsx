import { describe, expect, it, onTestFinished } from 'vitest';

import { type FactoryConfig, PersonaSchema, WorkflowSchema } from '../config/schema.js';
import { agentRun, taskView, tuiTestConfig } from '../testing/fake-factory-app.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';
import { PALETTE } from '../views/palette.js';
import { WHEEL_LINES } from './task-view/task-view-focus.js';
import { tabStripCells } from './task-view/task-view-state.js';

const PARAGRAPHS = 80;
/** More key presses than a file of PARAGRAPHS paragraphs has lines. */
const PAST_THE_END = 2 * PARAGRAPHS;
const LINK = 'https://example.com/finding';
const HEADER_CELL = { x: 4, y: 0 };
const RUN = agentRun('r1', { stage: 'survey', persona: 'writer', startedAt: '2026-01-01T10:00:00.000Z' });

/** A gate of a workflow fac does not ship; file: what the gate's persona writes, undefined for nothing. */
interface Gate {
  readonly stage: string;
  readonly file: string | undefined;
}

interface FileGate extends Gate {
  readonly tab: string;
  readonly file: string;
}

const CONTEXT_GATE: FileGate = { tab: 'Context', stage: 'survey', file: 'findings.md' };
const BRIEF_GATE: FileGate = { tab: 'Brief', stage: 'scope', file: 'brief.md' };
const BOTH_TABS = [CONTEXT_GATE, BRIEF_GATE];

const KEY_PAIRS = [
  { name: 'arrows', down: KEYS.down, up: KEYS.up },
  { name: 'j and k', down: 'j', up: 'k' },
];

function numbered(word: string): string[] {
  return Array.from({ length: PARAGRAPHS }, (_, index) => `${word} ${String(index + 1).padStart(2, '0')}`);
}

function gateConfig({ stage, file }: Gate): FactoryConfig {
  const writer = PersonaSchema.parse({
    name: 'writer',
    description: 'Writes',
    prompt: 'You write.',
    writes: file === undefined ? [] : [file],
  });

  return {
    ...tuiTestConfig(),
    workflow: WorkflowSchema.parse({
      stages: [{ name: stage, description: 'Write', persona: 'writer', gate: 'human' }],
    }),
    personas: new Map([[writer.name, writer]]),
  };
}

/** The TUI on a task that waits at a gate, with files longer than their pane; closed when the test ends. */
class ApprovalScreen {
  private constructor(
    readonly h: TuiHarness,
    private readonly question: string
  ) {}

  static async open(gate: Gate, missing?: string): Promise<ApprovalScreen> {
    const view = taskView('T-001', { status: 'awaiting_gate', stage: gate.stage, runs: [RUN] });
    const h = TuiHarness.create([view], { config: gateConfig(gate) });

    onTestFinished(() => {
      h.dispose();
    });

    ['brief.md', 'findings.md', 'notes.md']
      .filter(name => name !== missing)
      .forEach(name => {
        h.writeTaskFile('T-001', name, [`See ${LINK}`, ...numbered(name)].join('\n\n'));
      });

    h.writeRunLog('T-001', RUN, numbered('turn'));
    await h.start();

    return new ApprovalScreen(h, `Approve ${gate.stage} for T-001? y/n`);
  }

  asks(): boolean {
    return this.h.statusRow().includes(this.question);
  }

  /** The first cell of `text`. */
  cellOf(text: string): { x: number; y: number } {
    const rows = this.h.frame().split('\n');
    const y = rows.findIndex(row => row.includes(text));
    if (y < 0) {
      throw new Error(`"${text}" is not in the frame:\n${this.h.frame()}`);
    }

    return { x: rows[y]?.indexOf(text) ?? 0, y };
  }

  /** The number of the first line shown of the open file. */
  firstLine(): number {
    return Number(/lines (\d+)-/.exec(this.h.frame())?.[1]);
  }

  async hold(key: string): Promise<void> {
    await this.h.pressRapidly(...Array.from({ length: PAST_THE_END }, () => key));
  }

  /** Whether the Context card titled `title` has the cyan border. */
  isFocused(title: string): boolean {
    const { x, y } = this.cellOf(`│ ${title}`);

    return this.h.styledFrame().styleAt(y, x).fg === PALETTE.cyan;
  }

  async wheelOverFile(direction: 'down' | 'up'): Promise<void> {
    await this.h.wheel(direction, this.cellOf('lines '));
  }
}

describe('scroll keys in the approve prompt', () => {
  it.each(KEY_PAIRS)('$name scroll the Context file to its last line and back', async ({ down, up }) => {
    const screen = await ApprovalScreen.open(CONTEXT_GATE);
    await screen.h.press('a');
    expect(screen.firstLine()).toBe(1);

    await screen.hold(down);
    expect(screen.h.frame()).toContain('findings.md 80');
    expect(screen.h.frame()).toContain('> findings.md');

    await screen.hold(up);
    expect(screen.firstLine()).toBe(1);
    expect(screen.h.frame()).toContain('> findings.md');
    expect(screen.asks()).toBe(true);
  });

  it.each(KEY_PAIRS)('$name scroll brief.md, also after up at the top', async ({ down, up }) => {
    const screen = await ApprovalScreen.open(BRIEF_GATE);
    await screen.h.press('a');

    await screen.hold(down);
    expect(screen.h.frame()).toContain('brief.md 80');

    await screen.hold(up);
    expect(screen.firstLine()).toBe(1);
    expect(screen.h.tabCue()).toBe('panel');

    await screen.h.press(down);
    expect(screen.firstLine()).toBe(2);
    expect(screen.asks()).toBe(true);
  });

  it('gives the Context reader the focus border until the prompt closes', async () => {
    const screen = await ApprovalScreen.open(CONTEXT_GATE);
    await screen.h.press(KEYS.enter, 'a');
    expect(screen.isFocused('findings.md')).toBe(true);
    expect(screen.isFocused('Context')).toBe(false);

    await screen.h.press('n');

    expect(screen.isFocused('findings.md')).toBe(false);
    expect(screen.isFocused('Context')).toBe(true);
  });
});

describe('the wheel in the approve prompt', () => {
  it.each(BOTH_TABS)('scrolls the $tab file as far as without the prompt', async gate => {
    const screen = await ApprovalScreen.open(gate);
    await screen.h.press(KEYS.enter, 'a');

    await screen.wheelOverFile('down');
    expect(screen.firstLine()).toBe(1 + WHEEL_LINES);
    await screen.wheelOverFile('up');
    expect(screen.firstLine()).toBe(1);

    await screen.h.press('n');
    await screen.wheelOverFile('down');
    expect(screen.firstLine()).toBe(1 + WHEEL_LINES);
  });

  it.each(BOTH_TABS)('changes nothing over the header and the tab bar of $tab', async gate => {
    const screen = await ApprovalScreen.open(gate);
    await screen.h.press('a');
    await screen.wheelOverFile('down');
    const before = screen.h.rawFrame();

    await screen.h.wheel('down', HEADER_CELL);
    await screen.h.wheel('down', screen.cellOf('Overview'));

    expect(screen.h.rawFrame()).toBe(before);
  });

  it('changes nothing over the Context file list', async () => {
    const screen = await ApprovalScreen.open(CONTEXT_GATE);
    await screen.h.press('a');
    await screen.wheelOverFile('down');
    const before = screen.h.rawFrame();

    await screen.h.wheel('down', screen.cellOf('> findings.md'));
    await screen.h.wheel('up', screen.cellOf('> findings.md'));

    expect(screen.h.rawFrame()).toBe(before);
  });
});

describe('answering after scrolling', () => {
  it.each(BOTH_TABS)('clicks, keys and the wheel never approve in $tab', async gate => {
    const screen = await ApprovalScreen.open(gate);
    await screen.h.press('a', KEYS.down, 'j', 'k', KEYS.up);
    await screen.wheelOverFile('down');
    await screen.wheelOverFile('up');
    await screen.h.press('j');
    const before = screen.h.rawFrame();
    const log = tabStripCells(3).find(cell => cell.tab === 'log');

    await screen.h.click({ x: (log?.start ?? 0) + 1, y: screen.cellOf('Overview').y });
    await screen.h.click(screen.cellOf('lines '));

    expect(screen.h.rawFrame()).toBe(before);
    expect(screen.h.app.approve).not.toHaveBeenCalled();
    expect(screen.asks()).toBe(true);
  });

  it.each(BOTH_TABS)('a click opens a link in $tab only after the prompt closes', async gate => {
    const screen = await ApprovalScreen.open(gate);
    await screen.h.press(KEYS.enter, 'a');
    const before = screen.h.rawFrame();

    await screen.h.click(screen.cellOf(LINK));
    expect(screen.h.opened).toEqual([]);
    expect(screen.h.rawFrame()).toBe(before);

    await screen.h.press('n');
    await screen.h.click(screen.cellOf(LINK));
    expect(screen.h.opened).toEqual([LINK]);
  });

  it('a click on another Context file does not select it', async () => {
    const screen = await ApprovalScreen.open(CONTEXT_GATE);
    await screen.h.press('a', 'j');
    const before = screen.h.rawFrame();

    await screen.h.click(screen.cellOf('notes.md'));

    expect(screen.h.rawFrame()).toBe(before);
  });

  it.each(BOTH_TABS)('y approves once in $tab', async gate => {
    const screen = await ApprovalScreen.open(gate);
    await screen.h.press('a', 'j', 'j');
    await screen.wheelOverFile('down');

    await screen.h.press('y');

    expect(screen.h.app.approve).toHaveBeenCalledTimes(1);
    expect(screen.h.app.approve).toHaveBeenCalledWith('T-001', 'tui');
    expect(screen.asks()).toBe(false);
  });

  it.each([
    { name: 'n', key: 'n' },
    { name: 'esc', key: KEYS.esc },
  ])('$name cancels and returns to the task list', async ({ key }) => {
    const screen = await ApprovalScreen.open(CONTEXT_GATE);
    await screen.h.press('a', 'j');

    await screen.h.press(key);

    expect(screen.h.app.approve).not.toHaveBeenCalled();
    expect(screen.h.statusRow()).toContain('Approval cancelled.');
    expect(screen.h.activeTab()).toBeUndefined();
    expect(screen.h.selectedTaskId()).toBe('T-001');
  });

  it.each([
    { name: 'n', key: 'n' },
    { name: 'esc', key: KEYS.esc },
  ])('$name cancels and stays in the task view with the file list focused', async ({ key }) => {
    const screen = await ApprovalScreen.open(CONTEXT_GATE);
    await screen.h.press(KEYS.enter, 'a', 'j');

    await screen.h.press(key);
    expect(screen.h.app.approve).not.toHaveBeenCalled();
    expect(screen.h.statusRow()).toContain('Approval cancelled.');
    expect(screen.h.frame()).toContain('> findings.md');

    await screen.h.press(KEYS.down);
    expect(screen.h.frame()).toContain('> notes.md');
  });
});

describe('a gate with no file to show', () => {
  const NO_FILE = { stage: 'survey', file: undefined };
  const MISSING_FILE = { stage: 'survey', file: 'findings.md' };
  const TO_CONTEXT = [KEYS.enter, 'l', 'l', 'l', KEYS.down];

  it.each([
    { name: 'no key file, from the list', gate: NO_FILE, keys: [] },
    { name: 'no key file, from Log', gate: NO_FILE, keys: [KEYS.enter, 'L'] },
    { name: 'no key file, from Context', gate: NO_FILE, keys: TO_CONTEXT },
    { name: 'a missing file, from the list', gate: MISSING_FILE, keys: [] },
    { name: 'a missing file, from Log', gate: MISSING_FILE, keys: [KEYS.enter, 'L'] },
    { name: 'a missing file, from Context', gate: MISSING_FILE, keys: TO_CONTEXT },
    { name: 'a missing brief.md, from Brief', gate: BRIEF_GATE, keys: [KEYS.enter, 'l', 'l', KEYS.down] },
  ])('scrolls nothing: $name', async ({ gate, keys }) => {
    const screen = await ApprovalScreen.open(gate, gate.file);
    await screen.h.press(...keys, 'a');
    expect(screen.asks()).toBe(true);
    const before = screen.h.rawFrame();

    await screen.h.press(KEYS.down, 'j', KEYS.up, 'k');
    await screen.h.wheel('down', { x: 60, y: 15 });
    await screen.h.wheel('up', { x: 60, y: 15 });

    expect(screen.h.rawFrame()).toBe(before);
  });

  it.each([
    { name: 'y', key: 'y', approvals: 1, status: 'Approved survey for T-001.' },
    { name: 'n', key: 'n', approvals: 0, status: 'Approval cancelled.' },
    { name: 'esc', key: KEYS.esc, approvals: 0, status: 'Approval cancelled.' },
  ])('$name still answers', async ({ key, approvals, status }) => {
    const screen = await ApprovalScreen.open(NO_FILE);

    await screen.h.press('a', 'j', key);

    expect(screen.h.app.approve).toHaveBeenCalledTimes(approvals);
    expect(screen.h.statusRow()).toContain(status);
  });
});
