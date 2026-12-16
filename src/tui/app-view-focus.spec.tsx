import { afterEach, describe, expect, it } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';

import { agentRun, taskView } from '../testing/fake-factory-app.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';
import { PALETTE } from '../views/palette.js';
import { PANEL_TOP, type TerminalSize } from './screen-layout.js';

const harnesses: TuiHarness[] = [];

function harness(views: TaskView[], size?: Partial<TerminalSize>): TuiHarness {
  const h = TuiHarness.create(views, { size });
  harnesses.push(h);

  return h;
}

afterEach(() => {
  harnesses.splice(0).forEach(h => {
    h.dispose();
  });
});

function numbered(count: number): string {
  return Array.from({ length: count }, (_, index) => `line ${index + 1}`).join('\n');
}

function rows(h: TuiHarness): string[] {
  return h.frame().split('\n');
}

const RUNNING_RUN = agentRun('r1', { stage: 'plan', persona: 'planner', startedAt: '2026-01-01T10:00:00.000Z' });
const ASCII_FRAME = /^[\x20-\x7E\n\u256d\u256e\u2570\u256f\u2500\u2502\ue0b0\ue0b1]*$/;

describe('focus levels', () => {
  it('down enters the panel, up at the top leaves it, esc steps back', async () => {
    const h = harness([taskView('T-001', { status: 'running' })]);
    h.writeTaskFile('T-001', 'brief.md', numbered(60));
    await h.start();

    await h.press(KEYS.enter, 'l', 'l');
    expect(h.activeTab()).toBe('Brief');
    expect(h.tabCue()).toBe('tabs');
    await h.press(KEYS.down);
    expect(h.tabCue()).toBe('panel');
    await h.press(KEYS.up);
    expect(h.tabCue()).toBe('tabs');
    await h.press(KEYS.down, 'j', 'j', KEYS.up, KEYS.up);
    expect(h.tabCue()).toBe('panel');
    await h.press(KEYS.up);
    expect(h.tabCue()).toBe('tabs');
    await h.press(KEYS.down, KEYS.esc);
    expect(h.tabCue()).toBe('tabs');

    await h.press(KEYS.esc);
    expect(h.activeTab()).toBeUndefined();
    expect(h.frame()).toContain('T-001');
  });

  it('applies keys that arrive before the previous key has rendered', async () => {
    const h = harness([taskView('T-001', { status: 'running' })]);
    h.writeTaskFile('T-001', 'brief.md', 'brief body');
    h.writeTaskFile('T-001', 'plan.md', 'PLAN CONTENT');
    await h.start();
    await h.press(KEYS.enter);

    await h.pressRapidly('l', 'l', 'l', KEYS.down, 'j');

    expect(h.activeTab()).toBe('Context (2)');
    expect(h.frame()).toContain('> plan.md');
  });

  it('Context: esc steps reader -> list -> tabs -> dashboard', async () => {
    const h = harness([taskView('T-001', { status: 'running' })]);
    h.writeTaskFile('T-001', 'brief.md', 'brief body');
    h.writeTaskFile('T-001', 'plan.md', 'PLAN CONTENT');
    await h.start();

    await h.press(KEYS.enter, 'l', 'l', 'l');
    expect(h.activeTab()).toBe('Context (2)');
    await h.press(KEYS.down, 'j', KEYS.right);
    expect(h.frame()).toContain('PLAN CONTENT');
    expect(h.footerRow()).toContain('esc back to context');

    await h.press(KEYS.esc);
    expect(h.footerRow()).toContain('pick file');
    await h.press(KEYS.esc);
    expect(h.tabCue()).toBe('tabs');
    await h.press(KEYS.esc);
    expect(h.activeTab()).toBeUndefined();
  });

  it('L opens the Log tab with the panel focused from any level but the Chat input', async () => {
    const h = harness([taskView('T-001', { status: 'running' })]);
    h.writeTaskFile('T-001', 'brief.md', 'brief body');
    await h.start();

    await h.press(KEYS.enter, 'l', 'l', 'l', KEYS.down, KEYS.right, 'L');
    expect(h.activeTab()).toBe('Log');
    expect(h.tabCue()).toBe('panel');

    await h.press(KEYS.esc, 'h', 'h', 'h', 'h', KEYS.down);
    await h.type('L');
    expect(h.activeTab()).toBe('Chat');
    expect(h.frame()).toContain('> L');
  });
});

describe('Chat input', () => {
  it('enter sends like fac say and the message appears in the inbox and the Chat', async () => {
    const h = harness([taskView('T-001', { status: 'paused', runs: [RUNNING_RUN] })]);
    await h.start();

    await h.press(KEYS.enter, 'l', KEYS.down);
    expect(h.footerRow()).toContain('esc leave input');
    await h.type('keep it small');
    await h.press(KEYS.enter);

    expect(h.app.say).toHaveBeenCalledWith('T-001', 'keep it small');

    expect(h.app.inboxEvents('T-001')).toContainEqual(
      expect.objectContaining({ type: 'message', text: 'keep it small' })
    );

    await h.waitFor(frame => /you\s+12:00 {2}keep it small/.test(frame));
    expect(h.frame()).toContain('type a message to planner');
    expect(h.footerRow()).toContain('esc leave input');
  });

  it('t focuses the Chat input from any tab', async () => {
    const h = harness([taskView('T-001', { status: 'running' })]);
    h.writeTaskFile('T-001', 'brief.md', 'brief body');
    await h.start();

    await h.press(KEYS.enter, 'l', 'l', KEYS.down, 't');

    expect(h.activeTab()).toBe('Chat');
    expect(h.footerRow()).toContain('esc leave input');
  });

  it('letters typed in the input stay text and trigger no keys', async () => {
    const h = harness([taskView('T-001', { status: 'awaiting_gate' })]);
    await h.start();

    await h.press(KEYS.enter, 'l', KEYS.down);
    await h.type('qa?');

    expect(h.frame()).toContain('> qa?');
    expect(h.app.approve).not.toHaveBeenCalled();
    expect(h.frame()).not.toContain('Approve');
    expect(h.activeTab()).toBe('Chat');
  });

  it('esc leaves the input and keeps the draft', async () => {
    const h = harness([taskView('T-001', { status: 'running' })]);
    await h.start();

    await h.press(KEYS.enter, 'l', KEYS.down);
    await h.type('half a thought');
    await h.press(KEYS.esc);

    expect(h.tabCue()).toBe('tabs');
    expect(h.frame()).toContain('> half a thought');
    await h.press(KEYS.down);
    expect(h.footerRow()).toContain('esc leave input');
    expect(h.frame()).toContain('> half a thought');
  });

  it('the draft survives other tabs and the ? overlay, then sends', async () => {
    const h = harness([taskView('T-001', { status: 'running' })]);
    h.writeTaskFile('T-001', 'brief.md', 'brief body');
    await h.start();

    await h.press(KEYS.enter, 'l', KEYS.down);
    await h.type('hello');
    await h.press(KEYS.esc, KEYS.right);
    expect(h.activeTab()).toBe('Brief');
    await h.press('?');
    await h.press(KEYS.esc, KEYS.left);
    expect(h.activeTab()).toBe('Chat');
    expect(h.frame()).toContain('> hello');

    await h.press(KEYS.down, KEYS.enter);
    expect(h.app.say).toHaveBeenCalledWith('T-001', 'hello');
  });

  it('applies every edit in one stdin read', async () => {
    const h = harness([taskView('T-001', { status: 'running' })]);
    await h.start();
    await h.press(KEYS.enter, 'l', KEYS.down);
    await h.type('x');

    await h.press('abc\u007F\u007F');

    expect(h.frame()).toContain('> xa');
    expect(h.frame()).not.toContain('> xab');
  });

  it('long input scrolls sideways and the box stays three rows', async () => {
    const h = harness([taskView('T-001', { status: 'running' })]);
    await h.start();
    await h.press(KEYS.enter, 'l', KEYS.down);

    const text = `${'word '.repeat(28)}TAILMARK`;
    await h.type(text);
    const frame = rows(h);

    expect(frame).toHaveLength(40);
    expect(frame[40 - 6]).toContain('\u256d');
    expect(frame[40 - 5]).toContain('TAILMARK');
    expect(frame[40 - 4]).toContain('\u2570');
  });
});

describe('Chat history', () => {
  it('folds tool runs and tab expands them', async () => {
    const run = { ...RUNNING_RUN, endedAt: '2026-01-01T10:05:00.000Z' };
    const h = harness([taskView('T-001', { status: 'paused', runs: [run] })]);
    h.writeRunLog('T-001', run, [{ tool: 'Bash ls' }, { tool: 'Edit a.ts' }, { tool: 'Bash pnpm test' }, 'Done.']);
    await h.start();

    await h.press(KEYS.enter, 'l');
    expect(h.frame()).toContain('ran 3 tools (Bash x2, Edit x1)');
    expect(h.frame()).not.toContain('tool: Bash ls');
    const summary = h.styledFrame().styleOf('ran 3 tools');
    expect(summary?.fg).toBe(PALETTE.dim);

    await h.press(KEYS.down, KEYS.tab);
    expect(h.frame()).toContain('tool: Bash ls');
    expect(h.frame()).not.toContain('ran 3 tools');

    await h.press(KEYS.tab);
    expect(h.frame()).toContain('ran 3 tools (Bash x2, Edit x1)');
  });

  it('shows the thinking marker as the last history row while the stage runs', async () => {
    const h = harness([taskView('T-001', { status: 'running', runs: [RUNNING_RUN] })]);
    h.writeRunLog('T-001', RUNNING_RUN, ['Working on it.']);
    await h.start();

    await h.press(KEYS.enter, 'l');
    const frame = rows(h);
    const inputTop = frame.findIndex((row, index) => index > PANEL_TOP && row.startsWith('\u2502 \u256d'));
    const history = frame.slice(PANEL_TOP + 1, inputTop).filter(row => row.replace(/[\u2502 ]/g, '').length > 0);

    expect(history.at(-1)).toContain('planner      ... thinking');
    expect(h.styledFrame().styleOf('... thinking')?.fg).toBe(PALETTE.yellow);
  });

  it('pins the input on the bottom rows inside a cyan round border', async () => {
    const h = harness([taskView('T-001', { status: 'running' })]);
    await h.start();

    await h.press(KEYS.enter, 'l');
    const frame = rows(h);
    const panelBottom = 40 - 3;

    expect(frame[panelBottom]?.startsWith('\u2570')).toBe(true);
    expect(frame[panelBottom - 1]).toMatch(/^\u2502 \u2570\u2500+\u256f \u2502$/);
    expect(h.styledFrame().styleAt(panelBottom - 1, 2).fg).toBe(PALETTE.cyan);
    expect(frame[panelBottom - 2]).toContain('>');
  });
});

describe('focus cue', () => {
  it('fills the selected tab when the bar has focus and underlines it with a cyan border when the panel has focus', async () => {
    const h = harness([taskView('T-001', { status: 'running' })]);
    h.writeTaskFile('T-001', 'brief.md', 'brief body');
    await h.start();

    await h.press(KEYS.enter);
    const bar = h.styledFrame().styleOf(' Overview ');
    expect(bar?.bg).toBe(PALETTE.cyan);
    expect(bar?.fg).toBe(PALETTE.ink);
    expect(bar?.bold).toBe(true);

    await h.press('l', 'l', KEYS.down);
    const panel = h.styledFrame();
    const tab = panel.styleOf(' Brief ');
    expect(tab?.fg).toBe(PALETTE.cyan);
    expect(tab?.underline).toBe(true);
    expect(tab?.bg).toBeUndefined();
    expect(panel.styleAt(PANEL_TOP, 0).fg).toBe(PALETTE.cyan);

    await h.press(KEYS.esc);
    expect(h.styledFrame().styleAt(PANEL_TOP, 0).fg).toBe(PALETTE.border);
  });
});

describe('layout height', () => {
  it.each([
    { name: 'Overview', keys: [] },
    { name: 'Chat', keys: ['l'] },
    { name: 'Brief', keys: ['l', 'l'] },
    { name: 'Context', keys: ['l', 'l', 'l'] },
  ])('fills the terminal and follows resize on $name', async ({ keys }) => {
    const h = harness([taskView('T-001', { status: 'running' })], { rows: 50 });
    h.writeTaskFile('T-001', 'brief.md', numbered(80));
    await h.start();

    await h.press(KEYS.enter, ...keys);
    expect(rows(h)).toHaveLength(50);

    await h.resize({ columns: 100, rows: 30 });
    expect(rows(h)).toHaveLength(30);
  });
});

describe('footer', () => {
  it('lists the keys of the focused level, keys cyan and labels dim', async () => {
    const h = harness([taskView('T-001', { status: 'running' })]);
    h.writeTaskFile('T-001', 'brief.md', 'brief body');
    await h.start();

    await h.press(KEYS.enter);
    const last = rows(h).length - 1;
    const text = h.footerRow();
    expect(text).toBe('left/right tab  down enter tab  esc back  a approve  t talk  b back to stage  ? help');
    const styled = h.styledFrame();
    expect(styled.styleAt(last, 0).fg).toBe(PALETTE.cyan);
    expect(styled.styleAt(last, text.indexOf(' tab') + 1).fg).toBe(PALETTE.dim);

    await h.press('l', 'l', KEYS.down);
    expect(h.footerRow()).toBe('up/down scroll  esc back to tabs');
  });
});

describe('ASCII output', () => {
  function frames(h: TuiHarness): string[] {
    return [h.frame()];
  }

  it('uses ASCII plus round border and stage arrow characters only on every tab and level', async () => {
    const run = agentRun('r1', { stage: 'synthesize', persona: 'synthesizer', startedAt: '2026-01-01T10:00:00.000Z' });

    const blocked = taskView('T-001', {
      status: 'blocked',
      stage: 'synthesize',
      note: `command exited with code 1 ${'and more detail '.repeat(10)}`,
      runs: [run],
    });

    const view = { ...blocked, task: { ...blocked.task, title: 'T'.repeat(200) } };
    const running = taskView('T-002', { status: 'running', runs: [RUNNING_RUN] });
    const h = harness([view, running]);
    h.writeTaskFile('T-001', 'brief.md', `# Brief\n\n${'long words '.repeat(30)}\n`);
    h.writeTaskFile('T-001', 'design.md', 'Design canvas: https://claude.ai/artifact/abc');
    h.writeRunLog('T-001', run, [{ tool: 'Bash ls' }, { tool: 'Edit a.ts' }, 'Done.']);
    h.writeRunLog('T-002', RUNNING_RUN, ['Thinking about it.']);
    await h.start();

    const seen: string[] = [...frames(h)];

    const visit = async (...keys: string[]) => {
      await h.press(...keys);
      seen.push(...frames(h));
    };

    await visit(KEYS.enter);
    await visit(KEYS.down);
    await visit(KEYS.esc, 'l');
    await visit(KEYS.down);
    await visit(KEYS.tab);
    await visit(KEYS.esc, 'l');
    await visit(KEYS.down);
    await visit(KEYS.esc, 'l');
    await visit(KEYS.down);
    await visit(KEYS.right);
    await visit(KEYS.esc, KEYS.esc, 'l');
    await visit(KEYS.down);
    await visit(KEYS.esc, '?');
    await visit(KEYS.esc, KEYS.esc, KEYS.esc, 'j', KEYS.enter, 'l');

    seen.forEach(frame => {
      expect(frame).toMatch(ASCII_FRAME);
    });

    expect(seen.some(frame => frame.includes('... thinking'))).toBe(true);
  });
});
