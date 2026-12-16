import { afterEach, describe, expect, it } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';

import { type FactoryConfig, WorkflowSchema } from '../config/schema.js';
import { agentRun, commandRun, taskView, tuiTestConfig } from '../testing/fake-factory-app.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';
import { PALETTE } from '../views/palette.js';
import { type HeaderRows, panelTop, type TerminalSize } from './screen-layout.js';
import { tabStripCells, type ViewTab } from './task-view/task-view-state.js';
import { MOUSE_REPORTING_OFF, MOUSE_REPORTING_ON } from './terminal/terminal-mouse-mode.js';

const SIZE: TerminalSize = { columns: 100, rows: 40 };
const PR_URL = 'https://github.com/acme/app/pull/6';
const PLAN_RUN = agentRun('r1', { stage: 'plan', persona: 'planner', startedAt: '2026-01-01T10:00:00.000Z' });
const PR_RUN = commandRun('p1', { stage: 'pr', startedAt: '2026-01-01T11:00:00.000Z' });

const harnesses: TuiHarness[] = [];

function harness(views: TaskView[], config?: FactoryConfig): TuiHarness {
  const h = TuiHarness.create(views, { size: SIZE, ...(config === undefined ? {} : { config }) });
  harnesses.push(h);

  return h;
}

afterEach(() => {
  harnesses.splice(0).forEach(h => {
    h.dispose();
  });
});

function turns(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `turn ${String(index + 1).padStart(2, '0')}`);
}

/** The first cell of `text` in the plain frame. */
function cellOf(h: TuiHarness, text: string): { x: number; y: number } {
  const rows = h.frame().split('\n');
  const y = rows.findIndex(row => row.includes(text));
  if (y < 0) {
    throw new Error(`"${text}" is not in the frame:\n${h.frame()}`);
  }

  return { x: rows[y]?.indexOf(text) ?? 0, y };
}

/** A running task's header has no note. */
const HEADER_ROWS: HeaderRows = 2;

function tabCell(tab: ViewTab, fileCount: number): { x: number; y: number } {
  const cell = tabStripCells(fileCount).find(candidate => candidate.tab === tab);

  return { x: (cell?.start ?? 0) + 1, y: HEADER_ROWS };
}

function prHarness(): TuiHarness {
  const h = harness([taskView('T-001', { status: 'running', runs: [PR_RUN] })]);

  h.writeRawRunLog('T-001', PR_RUN, [
    JSON.stringify({ stream: 'stderr', text: 'Creating pull request for factory/T-001 into main' }),
    JSON.stringify({ stream: 'stdout', text: PR_URL }),
  ]);

  return h;
}

describe('links', () => {
  it('renders the PR and chat URLs as OSC 8 hyperlinks without widening any row', async () => {
    const h = prHarness();
    await h.start();
    await h.press(KEYS.enter);

    expect(h.styledFrame().styleOf('#6')?.link).toBe(PR_URL);

    expect(
      h
        .frame()
        .split('\n')
        .filter(row => row.length > SIZE.columns)
    ).toEqual([]);
  });

  it('a left click on the PR opens it', async () => {
    const h = prHarness();
    await h.start();
    await h.press(KEYS.enter);

    await h.click(cellOf(h, '#6'));

    expect(h.opened).toEqual([PR_URL]);
  });

  it('marks a URL in Chat as a hyperlink and a click opens it', async () => {
    const h = harness([taskView('T-001', { status: 'running', runs: [PLAN_RUN] })]);
    h.writeRunLog('T-001', PLAN_RUN, ['see https://example.com/x for details']);
    await h.start();
    await h.press(KEYS.enter, KEYS.right);

    expect(h.styledFrame().styleOf('https://example.com/x')?.link).toBe('https://example.com/x');

    expect(
      h
        .frame()
        .split('\n')
        .filter(row => row.length > SIZE.columns)
    ).toEqual([]);

    await h.click(cellOf(h, 'https://example.com/x'));

    expect(h.opened).toEqual(['https://example.com/x']);
  });
});

describe('wheel', () => {
  it('scrolls Chat history under the pointer while the tab bar keeps focus', async () => {
    const h = harness([taskView('T-001', { status: 'running', runs: [PLAN_RUN] })]);
    h.writeRunLog('T-001', PLAN_RUN, turns(60));
    await h.start();
    await h.press(KEYS.enter, KEYS.right);
    expect(h.frame()).toContain('turn 60');

    await h.wheel('up', { x: 4, y: panelTop(HEADER_ROWS) + 2 });

    expect(h.frame()).not.toContain('turn 60');
    expect(h.frame()).toContain('turn 57');
    expect(h.tabCue()).toBe('tabs');
  });

  it('scrolls the Context reader under the pointer', async () => {
    const h = harness([taskView('T-001', { status: 'running' })]);
    h.writeTaskFile('T-001', 'brief.md', turns(80).join('\n\n'));
    await h.start();
    await h.press(KEYS.enter);
    await h.click(tabCell('context', 1));
    expect(h.frame()).toContain('lines 1-');

    await h.wheel('down', cellOf(h, 'lines 1-'));

    expect(h.frame()).toContain('lines 4-');
  });

  it('scrolls the Stage times card only', async () => {
    const stages = Array.from({ length: 40 }, (_, index) => ({
      name: `step-${String(index + 1).padStart(2, '0')}`,
      description: 'Step',
      run: 'true',
    }));

    const config = { ...tuiTestConfig(), workflow: WorkflowSchema.parse({ stages }) };
    const h = TuiHarness.create([taskView('T-001', { status: 'running', stage: 'step-01' })], { config });
    harnesses.push(h);
    await h.start();
    await h.press(KEYS.enter);
    const now = cellOf(h, 'next');
    const bodyTop = { x: 4, y: cellOf(h, 'Stage times').y + 1 };
    expect(h.frame().split('\n')[bodyTop.y]).toContain('> step-01');

    await h.wheel('down', bodyTop);

    expect(h.frame().split('\n')[bodyTop.y]).toContain('  step-04');
    expect(cellOf(h, 'next')).toEqual(now);
    expect(h.tabCue()).toBe('tabs');
  });
});

describe('clicks', () => {
  it('a click on a tab label selects that tab with the tab bar focused', async () => {
    const h = harness([taskView('T-001', { status: 'running' })]);
    await h.start();
    await h.press(KEYS.enter);

    await h.click(tabCell('log', 0));

    expect(h.activeTab()).toBe('Log');
    expect(h.tabCue()).toBe('tabs');
  });

  it('a click on the Brief panel focuses it', async () => {
    const h = harness([taskView('T-001', { status: 'running' })]);
    h.writeTaskFile('T-001', 'brief.md', '# Brief\n\nBody.\n');
    await h.start();
    await h.press(KEYS.enter);
    await h.click(tabCell('brief', 1));
    expect(h.tabCue()).toBe('tabs');

    await h.click({ x: 4, y: panelTop(HEADER_ROWS) + 3 });

    expect(h.activeTab()).toBe('Brief');
    expect(h.tabCue()).toBe('panel');
  });

  it('a click on a Context row selects that file', async () => {
    const h = harness([taskView('T-001', { status: 'running' })]);
    h.writeTaskFile('T-001', 'brief.md', '# Brief title\n');
    h.writeTaskFile('T-001', 'plan.md', '# Plan title\n');
    await h.start();
    await h.press(KEYS.enter);
    await h.click(tabCell('context', 2));
    expect(h.frame()).toContain('Brief title');

    await h.click(cellOf(h, 'plan.md'));

    expect(h.frame()).toContain('> plan.md');
    expect(h.frame()).toContain('Plan title');
    expect(h.tabCue()).toBe('panel');
  });

  it('never types a mouse report into the Chat input', async () => {
    const h = harness([taskView('T-001', { status: 'running' })]);
    await h.start();
    await h.press(KEYS.enter, KEYS.right, KEYS.down);

    await h.wheel('up', { x: 4, y: 4 });
    await h.type('abc');

    expect(h.frame()).toContain('> abc');
    expect(h.frame()).not.toContain('[<');
  });
});

describe('dashboard', () => {
  it('a click selects a task row and the wheel moves the selection', async () => {
    const h = harness([taskView('T-001', { status: 'paused' }), taskView('T-002', { status: 'paused' })]);
    await h.start();
    expect(h.selectedTaskId()).toBe('T-001');

    const second = cellOf(h, 'T-002  -       paused');
    await h.click(second);

    expect(h.selectedTaskId()).toBe('T-002');
    expect(h.styledFrame().styleAt(second.y, second.x).bg).toBe(PALETTE.cyan);

    await h.wheel('up', second);

    expect(h.selectedTaskId()).toBe('T-001');
  });
});

describe('mouse mode', () => {
  it('turns reporting on at start and M toggles it with a status message', async () => {
    const h = harness([taskView('T-001', { status: 'running' })]);
    await h.start();
    expect(h.mouseWrites).toEqual([MOUSE_REPORTING_ON]);

    await h.press('M');
    expect(h.mouseWrites).toEqual([MOUSE_REPORTING_ON, MOUSE_REPORTING_OFF]);
    expect(h.frame()).toContain('Mouse off: drag to select text.');

    await h.press('M');
    expect(h.mouseWrites).toEqual([MOUSE_REPORTING_ON, MOUSE_REPORTING_OFF, MOUSE_REPORTING_ON]);
    expect(h.frame()).toContain('Mouse on.');
  });

  it('starts off with tui.mouse false and ignores clicks', async () => {
    const base = tuiTestConfig();

    const config: FactoryConfig = {
      ...base,
      workflow: WorkflowSchema.parse({
        stages: [{ name: 'plan', description: 'Plan it', persona: 'planner' }],
        tui: { mouse: false },
      }),
    };

    const h = harness([taskView('T-001', { status: 'running' })], config);
    await h.start();
    await h.press(KEYS.enter);

    await h.click(tabCell('log', 0));

    expect(h.mouseWrites).toEqual([]);
    expect(h.activeTab()).toBe('Overview');
  });
});

/** The list section heading, not the prompt section's "In the task list: prompt". */
const LIST_HEADING = /In the task list +│/;

describe('help overlay', () => {
  it('scrolls with the wheel and closes on a click', async () => {
    const h = harness([taskView('T-001', { status: 'running' })]);
    await h.start();
    await h.press('?');
    expect(h.frame()).toMatch(LIST_HEADING);

    await h.wheel('down', { x: 4, y: 4 });
    expect(h.frame()).not.toMatch(LIST_HEADING);

    await h.click({ x: 4, y: 4 });
    expect(h.frame()).not.toContain('Task view: tab bar');
    expect(h.frame()).toContain('Tasks');
  });
});
