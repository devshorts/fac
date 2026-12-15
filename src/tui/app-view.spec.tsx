import { afterEach, describe, expect, it } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';
import { BOARDS_NOT_PUBLISHED } from '../tasks/gate-questions.js';
import { agentRun, taskView } from '../testing/fake-factory-app.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';

const harnesses: TuiHarness[] = [];

function harness(views: TaskView[]): TuiHarness {
  const h = TuiHarness.create(views);
  harnesses.push(h);
  return h;
}

afterEach(() => {
  harnesses.splice(0).forEach((h) => h.dispose());
});

function numbered(count: number): string {
  return Array.from({ length: count }, (_, index) => `line ${String(index + 1).padStart(2, '0')}`).join('\n');
}

function tabStrip(frame: string): string {
  return frame.split('\n').find((line) => line.includes('Overview')) ?? '';
}

const PLAN_RUN = agentRun('r1', { stage: 'plan', persona: 'planner', startedAt: '2026-01-01T10:00:00.000Z' });

describe('task view', () => {
  it('opens on enter with the header and Overview, and esc returns to the list', async () => {
    const h = harness([taskView('T-001', { status: 'running' }), taskView('T-002', { status: 'paused' })]);
    await h.start();

    await h.press(KEYS.enter);

    expect(h.activeTab()).toBe('Overview');
    expect(h.frame()).toContain('T-001  Task T-001');
    expect(h.frame()).toContain('stage plan  size -  status running  persona planner (claude)');
    expect(h.frame()).not.toContain('T-002');

    await h.press(KEYS.esc);

    expect(h.activeTab()).toBeUndefined();
    expect(h.frame()).toContain('T-002');
  });

  it('shows the latest session name and id in the header', async () => {
    const h = harness([taskView('T-001', { status: 'running', runs: [{ ...PLAN_RUN, sessionId: 'sid-1' }] })]);
    await h.start();

    await h.press(KEYS.enter);

    expect(h.frame()).toContain('session fac T-001 plan (planner) (sid-1)');
  });

  it('shows Overview, Chat, Brief, existing files in order, then Log', async () => {
    const h = harness([taskView('T-001', { status: 'running' })]);
    ['design.md', 'brief.md', 'plan.md', 'notes.md'].forEach((name) => h.writeTaskFile('T-001', name, 'x'));
    await h.start();

    await h.press(KEYS.enter);
    const strip = tabStrip(h.frame());
    const order = ['Overview', 'Chat', 'Brief', 'plan.md', 'design.md', 'notes.md', 'Log'].map((label) => strip.indexOf(label));

    expect(order.every((position) => position >= 0)).toBe(true);
    expect(order).toEqual(order.toSorted((a, b) => a - b));
    expect(strip).not.toContain('questions.md');
    expect(strip).not.toContain('brief.md');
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
    await h.press(KEYS.enter, 'l', 'l', 'l');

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
    await h.press('l');
    expect(h.activeTab()).toBe('Log');
    expect(h.frame()).toContain('No output yet.');
    await h.press(KEYS.right);
    expect(h.activeTab()).toBe('Log');
    await h.press('h');
    expect(h.activeTab()).toBe('Brief');
  });

  it('scrolls a file tab one line at a time and stops at both ends', async () => {
    const h = harness([taskView('T-001', { status: 'running' })]);
    h.writeTaskFile('T-001', 'plan.md', numbered(40));
    await h.start();
    await h.press(KEYS.enter, 'l', 'l', 'l');
    expect(h.activeTab()).toBe('plan.md');

    expect(h.frame()).toContain('line 01');
    expect(h.frame()).not.toContain('line 21');
    const top = h.frame();
    await h.press('k');
    expect(h.frame()).toBe(top);

    await h.press('j');
    expect(h.frame()).toContain('line 21');
    expect(h.frame()).not.toContain('line 01');
    await h.press(KEYS.up);
    expect(h.frame()).toContain('line 01');

    await h.press(...Array.from({ length: 20 }, () => KEYS.down));
    expect(h.frame()).toContain('lines 21-40 of 40');
    const bottom = h.frame();
    await h.press('j');
    expect(h.frame()).toBe(bottom);
  });

  it('shows your reply and the agent reply in the Chat tab, oldest first', async () => {
    const view = taskView('T-001', { status: 'awaiting_gate', runs: [PLAN_RUN] });
    const h = harness([view]);
    h.writeRunLog('T-001', PLAN_RUN, ['Plan written; one question.']);
    h.app.inbox.set('T-001', [{ type: 'reply', stage: 'plan', text: 'Use the cache.', at: '2026-01-01T11:00:00.000Z' }]);
    await h.start();

    await h.press(KEYS.enter, 'l');
    const frame = h.frame();

    expect(h.activeTab()).toBe('Chat');
    expect(frame).toContain('planner (plan)  2026-01-01 10:00');
    expect(frame).toContain('you replied at plan  2026-01-01 11:00');
    expect(frame.indexOf('Plan written; one question.')).toBeLessThan(frame.indexOf('Use the cache.'));
  });

  it('sends a message typed into the Chat input and esc leaves the input', async () => {
    const h = harness([taskView('T-001', { status: 'running' })]);
    await h.start();
    await h.press(KEYS.enter, 'l');
    expect(h.frame()).toContain('t to type a message to the agent');

    await h.press('t');
    await h.type('keep it small');
    await h.press(KEYS.enter);
    expect(h.app.say).toHaveBeenCalledWith('T-001', 'keep it small');
    expect(h.activeTab()).toBe('Chat');

    await h.press('t');
    await h.type('draft');
    await h.press(KEYS.esc);
    expect(h.app.say).toHaveBeenCalledTimes(1);
    expect(h.frame()).toContain('Cancelled.');
    expect(h.activeTab()).toBe('Chat');
  });

  it('lists artifacts on Overview; up/down select, c copies and o opens the selected link', async () => {
    const h = harness([taskView('T-001', { status: 'running' })]);
    h.writeTaskFile('T-001', 'design.md', 'Design canvas: https://claude.ai/artifact/abc');
    h.writeTaskFile('T-001', 'review.md', 'PR https://github.com/acme/app/pull/7');
    await h.start();
    await h.press(KEYS.enter);

    expect(h.frame()).toContain('Design canvas: https://claude.ai/artifact/abc');
    expect(h.frame()).toContain('pull request: https://github.com/acme/app/pull/7');

    await h.press('c');
    expect(h.copied).toEqual(['https://claude.ai/artifact/abc']);

    await h.press('j', 'o');
    expect(h.opened).toEqual(['https://github.com/acme/app/pull/7']);
  });

  it('shows the unpublished boards notice on one line above Brief and Artifacts', async () => {
    const h = harness([taskView('T-001', { status: 'awaiting_gate', stage: 'design', boardsUnpublished: true })]);
    await h.start();

    await h.press(KEYS.enter);
    const lines = h.frame().split('\n');
    const notice = lines.findIndex((line) => line.includes(BOARDS_NOT_PUBLISHED));
    const columns = lines.findIndex((line) => line.includes('Brief') && line.includes('Artifacts'));

    expect(notice).toBeGreaterThanOrEqual(0);
    expect(notice).toBeLessThan(columns);
  });

  it('lists the recorded canvas first and hides the notice once published', async () => {
    const url = 'https://claude.ai/artifact/canvas';
    const h = harness([taskView('T-001', { status: 'awaiting_gate', stage: 'design', artifactUrl: url })]);
    h.writeTaskFile('T-001', 'review.md', 'PR https://github.com/acme/app/pull/7');
    await h.start();

    await h.press(KEYS.enter);

    expect(h.frame()).toContain(`> design canvas: ${url}`);
    expect(h.frame()).not.toContain(BOARDS_NOT_PUBLISHED);
  });

  it('shows the brief preview, decisions and live chat on Overview', async () => {
    const view = taskView('T-001', { status: 'awaiting_gate', runs: [PLAN_RUN] });
    const h = harness([view]);
    h.writeTaskFile('T-001', 'brief.md', '# Tabs\n\nAdd tabs.\nLine three.\nLine four.\n');
    h.writeTaskFile('T-001', 'decisions.md', '- Keep the footer short (designer)\n');
    h.writeRunLog('T-001', PLAN_RUN, ['Plan written.']);
    h.app.inbox.set('T-001', [{ type: 'approve', stage: 'plan', at: '2026-01-01T11:00:00.000Z' }]);
    await h.start();

    await h.press(KEYS.enter);
    const frame = h.frame();

    expect(frame).toContain('Line three.');
    expect(frame).not.toContain('Line four.');
    expect(frame).toContain('more in the Brief tab');
    expect(frame).toContain('- Approved plan (you)');
    expect(frame).toContain('- Keep the footer short (designer)');
    expect(frame).toContain('planner: Plan written.');
    expect(frame).toContain('you: approved plan');
  });

  it('r replies to the viewed task from inside the view', async () => {
    const h = harness([taskView('T-001', { status: 'running' }), taskView('T-002', { status: 'awaiting_gate' })]);
    await h.start();

    await h.press(KEYS.enter, 'r');
    await h.type('go on');
    await h.press(KEYS.enter);

    expect(h.app.reply).toHaveBeenCalledWith('T-002', 'go on');
    expect(h.activeTab()).toBe('Overview');
  });
});
