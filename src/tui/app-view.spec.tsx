import { afterEach, describe, expect, it } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';

import { BOARDS_NOT_PUBLISHED } from '../tasks/gate-questions.js';
import { agentRun, commandRun, taskView, tuiTestConfig } from '../testing/fake-factory-app.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';
import { PALETTE } from '../views/palette.js';
import { PANEL_TOP, TAB_STRIP_ROW, type TerminalSize } from './screen-layout.js';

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
  return Array.from({ length: count }, (_, index) => `line ${String(index + 1).padStart(2, '0')}`).join('\n');
}

function rows(h: TuiHarness): string[] {
  return h.frame().split('\n');
}

const PLAN_RUN = agentRun('r1', { stage: 'plan', persona: 'planner', startedAt: '2026-01-01T10:00:00.000Z' });
const PR_RUN = commandRun('p1', { stage: 'pr', startedAt: '2026-01-01T12:00:00.000Z', exitCode: 0 });
const PR_URL = 'https://github.com/acme/app/pull/6';
const CREATING_LINE = JSON.stringify({ stream: 'stderr', text: 'Creating pull request for factory/T-001 into main' });
const URL_LINE = JSON.stringify({ stream: 'stdout', text: PR_URL });

describe('task view', () => {
  it('opens on enter with the header and Overview, and esc returns to the list', async () => {
    const h = harness([taskView('T-001', { status: 'running' }), taskView('T-002', { status: 'paused' })]);
    await h.start();

    await h.press(KEYS.enter);

    expect(h.activeTab()).toBe('Overview');
    expect(h.frame()).toContain('T-001  Task T-001');
    expect(h.frame()).not.toContain('T-002');

    await h.press(KEYS.esc);

    expect(h.activeTab()).toBeUndefined();
    expect(h.frame()).toContain('T-002');
  });

  it('shows exactly six tabs on one line at 80 columns', async () => {
    const h = harness([taskView('T-001', { status: 'running' })], { columns: 80 });

    ['design.md', 'brief.md', 'plan.md', 'notes.md'].forEach(name => {
      h.writeTaskFile('T-001', name, 'x');
    });

    await h.start();

    await h.press(KEYS.enter);
    const strip = rows(h)[TAB_STRIP_ROW] ?? '';

    expect(strip.trim().replace(/ +/g, ' ')).toBe('Overview Chat Brief Context (4) Files Log');

    expect(
      rows(h)
        .slice(0, PANEL_TOP)
        .some(row => row.includes('plan.md'))
    ).toBe(false);
  });

  it('shows the size and the latest session name and id on Overview', async () => {
    const run = { ...PLAN_RUN, sessionId: 'sid-1' };

    const h = harness(
      [taskView('T-001', { status: 'running', size: { value: 'small', source: 'given' }, runs: [run] })],
      { columns: 140 }
    );

    await h.start();

    await h.press(KEYS.enter);

    expect(h.frame()).toMatch(/size {4}small \(set by --size\)/);
    expect(h.frame()).toContain('session fac T-001 plan (planner) (sid-1)');
  });

  it('shows the unpublished boards notice on the row above the Brief and Artifacts cards', async () => {
    const h = harness([taskView('T-001', { status: 'awaiting_gate', stage: 'design', boardsUnpublished: true })]);
    await h.start();

    await h.press(KEYS.enter);
    const lines = rows(h);

    expect(lines[PANEL_TOP]).toContain(BOARDS_NOT_PUBLISHED);
    expect(h.styledFrame().styleOf(BOARDS_NOT_PUBLISHED)?.fg).toBe(PALETTE.yellow);
    expect(lines[PANEL_TOP + 1]).toMatch(/^\u256d/);
    expect(lines[PANEL_TOP + 2]).toContain('Brief');
    expect(lines[PANEL_TOP + 2]).toContain('Artifacts');
  });

  it('lists the recorded canvas among the links and hides the notice once published', async () => {
    const url = 'https://claude.ai/artifact/canvas';

    const h = harness([taskView('T-001', { status: 'awaiting_gate', stage: 'design', artifactUrl: url })], {
      columns: 140,
    });

    await h.start();

    await h.press(KEYS.enter);

    expect(h.frame()).toContain(`design canvas  ${url}`);
    expect(h.frame()).not.toContain(BOARDS_NOT_PUBLISHED);
  });

  it('shows why the last run was skipped on the Log tab', async () => {
    const skippedRun = {
      runId: 'r9',
      stage: 'plan',
      kind: 'skipped' as const,
      startedAt: '2026-01-01T10:00:00.000Z',
      endedAt: '2026-01-01T10:00:00.000Z',
      skipReason: 'size small is not in [medium, large]',
    };

    const h = harness([taskView('T-001', { status: 'running', runs: [skippedRun] })]);
    await h.start();
    await h.press(KEYS.enter, 'L');

    expect(h.activeTab()).toBe('Log');
    expect(h.frame()).toContain('Skipped: size small is not in [medium, large]');
  });

  it('right and l step forward, left and h step back, clamped at both ends', async () => {
    const h = harness([taskView('T-001', { status: 'running' })]);
    h.writeTaskFile('T-001', 'brief.md', 'BRIEF BODY');
    await h.start();
    await h.press(KEYS.enter);

    await h.press(KEYS.left);
    expect(h.activeTab()).toBe('Overview');
    await h.press(KEYS.right);
    expect(h.activeTab()).toBe('Chat');
    await h.press('l');
    expect(h.activeTab()).toBe('Brief');
    expect(h.frame()).toContain('BRIEF BODY');
    await h.press('l', 'l', 'l');
    expect(h.activeTab()).toBe('Log');
    expect(h.frame()).toContain('No output yet.');
    await h.press(KEYS.right);
    expect(h.activeTab()).toBe('Log');
    await h.press('h');
    expect(h.activeTab()).toBe('Files');
    await h.press('h');
    expect(h.activeTab()).toBe('Context (1)');
  });

  it('scrolls Brief one line at a time inside the panel and stops at the bottom', async () => {
    const h = harness([taskView('T-001', { status: 'running' })]);
    h.writeTaskFile('T-001', 'brief.md', numbered(40));
    await h.start();
    await h.press(KEYS.enter, 'l', 'l', KEYS.down);
    expect(h.tabCue()).toBe('panel');

    expect(h.frame()).toContain('line 01');
    expect(h.frame()).toContain('lines 1-30 of 40');
    expect(h.frame()).not.toContain('line 31');

    await h.press('j');
    expect(h.frame()).toContain('line 31');
    expect(h.frame()).not.toContain('line 01');
    await h.press(KEYS.up);
    expect(h.frame()).toContain('line 01');

    await h.press(...Array.from({ length: 12 }, () => KEYS.down));
    expect(h.frame()).toContain('lines 11-40 of 40');
    const bottom = h.frame();
    await h.press('j');
    expect(h.frame()).toBe(bottom);
  });

  it('shows the agent and your reply in Chat under a stage divider, oldest first', async () => {
    const view = taskView('T-001', { status: 'awaiting_gate', runs: [PLAN_RUN] });
    const h = harness([view]);
    h.writeRunLog('T-001', PLAN_RUN, ['Plan written; one question.']);

    h.app.inbox.set('T-001', [
      { type: 'reply', stage: 'plan', text: 'Use the cache.', at: '2026-01-01T11:00:00.000Z' },
    ]);

    await h.start();

    await h.press(KEYS.enter, 'l');
    const frame = h.frame();

    expect(h.activeTab()).toBe('Chat');
    expect(frame).toContain('--- plan 10:00');
    expect(frame).toContain('planner      10:00  Plan written; one question.');
    expect(frame).toContain('you          11:00  Use the cache.');
    expect(frame.indexOf('Plan written; one question.')).toBeLessThan(frame.indexOf('Use the cache.'));
    expect(h.styledFrame().styleOf('planner ')?.fg).toBe(PALETTE.magenta);
    expect(h.styledFrame().styleOf('you      ')?.fg).toBe(PALETTE.cyan);
  });

  it('t focuses the pinned Chat input; enter sends and esc leaves without cancelling', async () => {
    const h = harness([taskView('T-001', { status: 'running' })]);
    await h.start();
    await h.press(KEYS.enter, 'l');
    expect(h.frame()).toContain('down to type a message');
    await h.press(KEYS.left);

    await h.press('t');
    expect(h.activeTab()).toBe('Chat');
    await h.type('keep it small');
    await h.press(KEYS.enter);
    expect(h.app.say).toHaveBeenCalledWith('T-001', 'keep it small');
    expect(h.frame()).toContain('Sent to T-001.');

    await h.type('draft');
    await h.press(KEYS.esc);
    expect(h.app.say).toHaveBeenCalledTimes(1);
    expect(h.frame()).not.toContain('Cancelled.');
    expect(h.activeTab()).toBe('Chat');
    expect(h.tabCue()).toBe('tabs');
  });

  it('lists the PR first among the links; in Artifacts c copies and o opens the selected link', async () => {
    const h = harness([taskView('T-001', { status: 'running' })]);
    h.writeTaskFile('T-001', 'design.md', 'Design canvas: https://claude.ai/artifact/abc');
    h.writeTaskFile('T-001', 'review.md', 'PR https://github.com/acme/app/pull/7');
    await h.start();
    await h.press(KEYS.enter);

    expect(h.frame()).toContain('PR      #7');
    expect(h.frame()).toContain('Design canvas');
    expect(h.frame()).toContain('design  design.md');

    await h.press(KEYS.down, KEYS.tab, 'c');
    expect(h.copied).toEqual(['https://github.com/acme/app/pull/7']);

    await h.press('j', 'o');
    expect(h.opened).toEqual(['https://claude.ai/artifact/abc']);
  });

  it('shows the rendered brief, decisions and live chat on Overview', async () => {
    const view = taskView('T-001', { status: 'awaiting_gate', runs: [PLAN_RUN] });
    const h = harness([view]);
    h.writeTaskFile('T-001', 'brief.md', '# Tabs\n\nAdd tabs.\nLine three.\nLine four.\n');
    h.writeTaskFile('T-001', 'decisions.md', '- Keep the footer short (designer)\n');
    h.writeRunLog('T-001', PLAN_RUN, ['Plan written.']);
    h.app.inbox.set('T-001', [{ type: 'approve', stage: 'plan', at: '2026-01-01T11:00:00.000Z' }]);
    await h.start();

    await h.press(KEYS.enter);
    const frame = h.frame();

    expect(frame).toContain('Tabs');
    expect(frame).not.toContain('# Tabs');
    expect(frame).toContain('Line four.');
    expect(frame).not.toContain('more lines');
    expect(frame).toContain('+ Approved plan (unknown)');
    expect(frame).toContain('+ Keep the footer short (designer)');
    expect(frame).toContain('Plan written.');
    expect(frame).toContain('approved plan');
  });

  it('ends a brief that does not fit the card with a count of the lines below', async () => {
    const h = harness([taskView('T-001', { status: 'running' })]);
    h.writeTaskFile('T-001', 'brief.md', numbered(20));
    await h.start();

    await h.press(KEYS.enter);

    expect(h.frame()).toMatch(/\d+ more lines/);
    expect(h.frame()).not.toContain('line 20');
  });

  it('r replies to the viewed task from inside the view', async () => {
    const h = harness([taskView('T-001', { status: 'running' }), taskView('T-002', { status: 'awaiting_gate' })]);
    await h.start();

    await h.press(KEYS.enter, 'r');
    await h.type('go on');
    await h.press(KEYS.enter);

    expect(h.app.reply).toHaveBeenCalledWith('T-002', 'go on', 'tui');
    expect(h.activeTab()).toBe('Overview');
  });
});

describe('Context tab', () => {
  it('lists every task file and reads the selected one', async () => {
    const h = harness([taskView('T-001', { status: 'running' })]);
    h.writeTaskFile('T-001', 'brief.md', '# Brief title\n');
    h.writeTaskFile('T-001', 'plan.md', '# Plan title\n');
    h.writeTaskFile('T-001', 'design.md', 'design body');
    h.writeTaskFile('T-001', 'notes.md', 'notes body');
    await h.start();
    await h.press(KEYS.enter, 'l', 'l', 'l');
    expect(h.activeTab()).toBe('Context (4)');

    ['brief.md', 'plan.md', 'design.md', 'notes.md'].forEach(name => {
      expect(h.frame()).toContain(name);
    });

    await h.press(KEYS.down);
    expect(h.frame()).toContain('> brief.md');
    expect(h.frame()).toContain('Brief title');
    expect(h.frame()).not.toContain('# Brief title');

    await h.press('j');
    expect(h.frame()).toContain('> plan.md');
    expect(h.frame()).toContain('Plan title');
  });

  it('says so when the task has no files', async () => {
    const h = harness([taskView('T-001', { status: 'running' })]);
    await h.start();
    await h.press(KEYS.enter, 'l', 'l', 'l');

    expect(h.activeTab()).toBe('Context (0)');
    expect(h.frame()).toContain('No task files yet.');
  });
});

describe('header', () => {
  it('shows id, title, stages, one pill and a note', async () => {
    const h = harness([
      taskView('T-001', { status: 'blocked', stage: 'synthesize', note: 'command exited with code 1' }),
    ]);

    await h.start();

    await h.press(KEYS.enter);
    const header = rows(h).slice(0, 3);

    expect(header[0]).toContain('T-001');
    expect(header[1]).toContain(' plan  synthesize  design    blocked ');
    expect(header[2]).toContain('x synthesize: command exited with code 1');
    expect(header.join('\n').match(/blocked/g)).toHaveLength(1);
    expect(h.frame()).not.toContain('Waiting on you:');
    const styled = h.styledFrame();
    expect(styled.styleOf('T-001')?.bold).toBe(true);
    expect(styled.styleOf(' synthesize ')).toMatchObject({ fg: PALETTE.ink, bg: PALETTE.red, bold: true });
    expect(styled.styleOf(' blocked ')?.bg).toBe(PALETTE.red);
  });

  it('keeps the header to three rows when the stage row fills the width', async () => {
    const h = harness(
      [taskView('T-001', { status: 'blocked', stage: 'synthesize', note: 'command exited with code 1' })],
      { columns: 37 }
    );

    await h.start();

    await h.press(KEYS.enter);
    const frame = rows(h);

    expect(frame[1]).toHaveLength(37);
    expect(frame[1]?.endsWith(' blocked ')).toBe(true);
    expect(frame[2]?.startsWith('x synthesize:')).toBe(true);
    expect(frame[TAB_STRIP_ROW]).toContain('Overview');
  });

  it.each([
    {
      kind: 'change' as const,
      stage: 'synthesize',
      powerline: true,
      row: ' plan \ue0b0 synthesize \ue0b0 design \ue0b0',
    },
    { kind: 'change' as const, stage: 'synthesize', powerline: false, row: ' plan  synthesize  design    blocked ' },
    { kind: 'onboard' as const, stage: 'scan', powerline: true, row: ' scan \ue0b0 trial-checks \ue0b1' },
    { kind: 'onboard' as const, stage: 'scan', powerline: false, row: ' scan  trial-checks \u2502 propose ' },
  ])('draws the stage row of a $kind task with tui.powerline $powerline', async ({ kind, stage, powerline, row }) => {
    const h = TuiHarness.create([taskView('T-001', { status: 'blocked', stage, kind })], {
      config: tuiTestConfig({ powerline }),
    });

    harnesses.push(h);
    await h.start();

    await h.press(KEYS.enter);

    expect(rows(h)[1]).toContain(row);
  });
});

describe('Overview cards', () => {
  it('renders four cards, Brief and Artifacts at 3:2, Live chat down to the status row', async () => {
    const h = harness([taskView('T-001', { status: 'running' })], { columns: 100, rows: 40 });
    h.writeTaskFile('T-001', 'brief.md', 'brief');
    await h.start();
    await h.press(KEYS.enter);
    const frame = rows(h);
    const styled = h.styledFrame();
    const cardTop = /\u256d\u2500*\u256e/g;

    const firstTop = frame.findIndex(row => row.includes('\u256d'));
    expect(firstTop).toBe(PANEL_TOP);
    expect([...(frame[firstTop] ?? '').matchAll(cardTop)].map(match => match[0].length)).toEqual([60, 40]);
    expect(frame[firstTop + 1]).toMatch(/Brief .*Artifacts/);

    ['Decisions', 'Live chat'].forEach(heading => {
      const row = frame.findIndex(line => line.startsWith(`\u2502 ${heading}`));
      expect(frame[row - 1]?.startsWith('\u256d')).toBe(true);
    });

    expect(styled.styleOf('\u256d')?.fg).toBe(PALETTE.border);
    const headingRow = firstTop + 1;
    const brief = styled.styleAt(headingRow, frame[headingRow]?.indexOf('Brief') ?? 0);
    expect(brief.fg).toBe(PALETTE.cyan);
    expect(brief.bold).toBe(true);
    expect(frame).toHaveLength(40);
    expect(frame[40 - 3]?.startsWith('\u2570')).toBe(true);
  });
});

describe('Artifacts', () => {
  async function prHarness(logLines: readonly string[], files: Record<string, string> = {}): Promise<TuiHarness> {
    const h = harness([taskView('T-001', { status: 'running', runs: [PR_RUN] })]);
    h.writeRawRunLog('T-001', PR_RUN, logLines);

    Object.entries(files).forEach(([name, content]) => {
      h.writeTaskFile('T-001', name, content);
    });

    await h.start();
    await h.press(KEYS.enter);

    return h;
  }

  it('shows the PR from a command run log with its state and the branch', async () => {
    const h = await prHarness([CREATING_LINE, URL_LINE]);

    expect(h.frame()).toContain('PR      #6 open');
    expect(h.frame()).toContain('branch  factory/T-001');
    expect(h.frame()).not.toContain('No links yet');

    await h.press(KEYS.down, KEYS.tab, 'c');
    expect(h.copied).toEqual([PR_URL]);
  });

  it('shows no state word when the log only has the URL', async () => {
    const h = await prHarness([URL_LINE]);
    const row = rows(h).find(line => line.includes('PR      #6')) ?? '';

    expect(row).not.toMatch(/#6 (open|merged|closed)/);
  });

  it('lists design files', async () => {
    const h = await prHarness([URL_LINE], { 'design.md': 'design' });

    expect(h.frame()).toContain('design  design.md');
  });

  it('says No links yet only when there is no PR, design file or link', async () => {
    const h = harness([taskView('T-001', { status: 'running' })]);
    await h.start();
    await h.press(KEYS.enter);

    expect(h.frame()).toContain('No links yet.');
    expect(h.frame()).toContain('branch  factory/T-001');
  });
});

describe('dashboard URL', () => {
  it('shows the URL of a live fac web server at the right of the status row', async () => {
    const h = harness([taskView('T-001', { status: 'ready' })]);
    h.dashboardUrl = 'http://127.0.0.1:52314/';
    await h.start();

    const statusRow = h.frame().split('\n').at(-2);
    expect(statusRow).toMatch(/^\s+Web: http:\/\/127\.0\.0\.1:52314\/$/);
  });

  it('shows no Web label without a live server', async () => {
    const h = harness([taskView('T-001', { status: 'ready' })]);
    await h.start();

    expect(h.frame()).not.toContain('Web:');
  });
});
