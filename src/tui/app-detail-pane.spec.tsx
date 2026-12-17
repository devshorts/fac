import { afterEach, describe, expect, it } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';

import { FactoryError } from '../engine/errors.js';
import { agentRun, commandRun, pipelineTestConfig, taskView } from '../testing/fake-factory-app.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';

const harnesses: TuiHarness[] = [];

afterEach(() => {
  harnesses.splice(0).forEach(h => {
    h.dispose();
  });
});

const STRUCTURE_RUN = agentRun('r1', { stage: 'structure', persona: 'critic', startedAt: '2026-01-01T11:00:00.000Z' });
const PR_RUN = commandRun('r2', { stage: 'pr', startedAt: '2026-01-01T11:30:00.000Z', exitCode: 1 });
const PR_URL = 'https://github.com/acme/app/pull/6';

const STRUCTURE_MD = [
  '# Structure',
  '',
  '## Findings',
  '1. high, src/a.ts: split the module',
  '2. low, src/b.ts: rename it',
  '',
  '## Summary',
  'Fix.',
].join('\n');

function blockedAtStructure(id: string): TaskView {
  const view = taskView(id, {
    status: 'blocked',
    stage: 'structure',
    runs: [STRUCTURE_RUN],
    note: 'structure failed (failed 3 times)',
  });

  return { ...view, task: { ...view.task, loops: { structure: 3 } } };
}

async function started(views: TaskView[], setup: (h: TuiHarness) => void = () => undefined): Promise<TuiHarness> {
  const h = TuiHarness.create(views, { config: pipelineTestConfig(), now: new Date('2026-01-01T11:10:00.000Z') });
  harnesses.push(h);
  setup(h);
  await h.start();

  return h;
}

function stderrLine(text: string): string {
  return JSON.stringify({ stream: 'stderr', text });
}

describe('dashboard detail pane', () => {
  it('opens with why a task is blocked: the stage, the loops and the findings', async () => {
    const h = await started([blockedAtStructure('T-001')], harness => {
      harness.writeTaskFile('T-001', 'structure.md', STRUCTURE_MD);
    });

    expect(h.frame()).toContain('Blocked at structure after 3 loops');
    expect(h.frame()).toContain('Findings in structure.md');
    expect(h.frame()).toContain('1. high, src/a.ts: split the module');
    expect(h.frame()).toContain('2. low, src/b.ts: rename it');
  });

  it('shows why a git failure blocked the task', async () => {
    const note = 'git push failed: fatal: no access; fix it, then fac resume T-001';

    const h = await started([taskView('T-001', { status: 'blocked', stage: 'pr', runs: [PR_RUN], note })]);

    expect(h.frame()).toContain(note);
  });

  it('lists the conflicting files of a failed pr rebase', async () => {
    const view = taskView('T-001', { status: 'blocked', stage: 'pr', runs: [PR_RUN], note: 'pr failed' });

    const h = await started([view], harness => {
      harness.writeRawRunLog('T-001', PR_RUN, [
        stderrLine('rebase conflict: factory/T-001 does not rebase cleanly onto origin/main; conflicting files:'),
        stderrLine('src/a.ts'),
        stderrLine('src/b.ts'),
      ]);
    });

    expect(h.frame()).toContain('Conflicting files');
    expect(h.frame()).toMatch(/ {2}src\/a\.ts/);
    expect(h.frame()).toMatch(/ {2}src\/b\.ts/);
  });

  it('names where a gate was approved in the decisions', async () => {
    const h = await started([taskView('T-001', { status: 'running', stage: 'structure' })], harness =>
      harness.app.inbox.set('T-001', [
        { type: 'approve', stage: 'plan', at: '2026-01-01T11:00:00.000Z', source: 'tui' },
      ])
    );

    expect(h.frame()).toContain('+ Approved plan (TUI)');
  });

  it('links a merged PR with an OSC 8 hyperlink', async () => {
    const run = commandRun('r3', { stage: 'pr', startedAt: '2026-01-01T11:00:00.000Z', exitCode: 0 });

    const h = await started([taskView('T-001', { status: 'done', stage: 'pr', runs: [run] })], harness => {
      harness.writeRawRunLog('T-001', run, [
        JSON.stringify({ stream: 'stdout', text: `Merged pull request ${PR_URL}` }),
      ]);
    });

    await h.press('A');

    expect(h.frame()).toContain('#6 merged');
    expect(h.rawFrame()).toContain(`\u001B]8;;${PR_URL}`);
  });

  it('shows the status line with time in stage from the injected clock', async () => {
    const view = taskView('T-001', { status: 'running', stage: 'structure', runs: [STRUCTURE_RUN] });
    const h = await started([view]);

    expect(h.frame()).toContain('structure  -  running  10m00s in stage');
    expect(h.frame()).not.toContain('Blocked');
  });

  it('toggles branch, worktree, session and resume with i', async () => {
    const h = await started([taskView('T-001', { status: 'running', stage: 'structure' })]);
    const internals = /^.*│(branch|worktree|session|resume) /m;

    expect(h.frame()).not.toMatch(internals);
    await h.press('i');
    expect(h.frame()).toContain('branch    factory/T-001');
    expect(h.frame()).toContain('worktree  .factory/worktrees/T-001');
    await h.press('i');
    expect(h.frame()).not.toContain('branch    factory/T-001');
  });
});

describe('dashboard detail pane of a task that has not started', () => {
  const BRIEF = [
    '# Export',
    '',
    'Opening words.',
    '',
    '## Problem',
    'Users cannot',
    'export `csv` files.',
    '',
    'More detail.',
  ].join('\n');

  it('shows the place in the queue and the Problem paragraph of brief.md', async () => {
    const waiting = taskView('T-002', { status: 'ready', stage: 'plan', queueRank: 'a0', dependsOn: ['T-001'] });

    const h = await started([taskView('T-001', { status: 'running', stage: 'structure' }), waiting], harness => {
      harness.writeTaskFile('T-002', 'brief.md', BRIEF);
    });

    await h.press('j');

    expect(h.frame()).toContain('number 1 in the queue; waits for T-001');
    expect(h.frame()).toContain('Users cannot export csv files.');
    expect(h.frame()).toContain('its Brief tab shows the whole brief');
    expect(h.frame()).not.toContain('Opening words.');
    expect(h.frame()).not.toContain('changes ');
  });

  it('shows the first paragraph of a brief with no Problem section for a paused task with nothing built', async () => {
    const h = await started(
      [taskView('T-001', { status: 'paused', stage: 'plan', note: 'paused by user' })],
      harness => {
        harness.app.worktreeChanges.mockResolvedValue({ committed: [], uncommitted: [] });
        harness.writeTaskFile('T-001', 'brief.md', '# Export\n\nOpening words.\n\nMore detail.');
      }
    );

    await h.waitFor(frame => frame.includes('Opening words.'));
    expect(h.frame()).toContain('paused by user');
    expect(h.frame()).not.toContain('More detail.');
  });

  it('keeps the status line on screen under a long brief in a short stacked terminal', async () => {
    const h = TuiHarness.create([taskView('T-001', { status: 'ready', stage: 'plan', queueRank: 'a0' })], {
      size: { columns: 80, rows: 24 },
    });

    harnesses.push(h);
    h.writeTaskFile('T-001', 'brief.md', `# Export\n\n${'many words '.repeat(200)}`);
    await h.start();

    expect(h.frame()).toContain('number 1 in the queue');
    expect(h.frame()).toMatch(/\.\.\. +│/);
    expect(h.frame()).toContain('its Brief tab shows the whole brief');
    expect(h.frame()).toContain('plan  -  ready  - in stage');
  });

  it('shows no summary, hint or error without a brief.md', async () => {
    const h = await started([taskView('T-001', { status: 'ready', stage: 'plan', queueRank: 'a0' })]);

    expect(h.frame()).toContain('number 1 in the queue');
    expect(h.frame()).not.toContain('Brief tab');
    expect(h.statusRow().trim()).toBe('');
  });
});

describe('dashboard prompt', () => {
  const running = taskView('T-001', { status: 'running', stage: 'structure' });

  it('focuses when the selection moves onto a blocked task; esc returns keys to the list', async () => {
    const h = await started([running, blockedAtStructure('T-002')]);

    expect(h.frame()).toContain('m message');
    await h.press('j', 'k');
    expect(h.frame()).toContain('esc leave prompt');
    await h.press(KEYS.esc);
    expect(h.frame()).toContain('m message');
    await h.press('j');
    expect(h.frame()).toContain('> m: message the running agent');
    expect(h.frame()).toContain('m message');
  });

  it('shows typed text under five findings in a short stacked terminal', async () => {
    const h = TuiHarness.create([running, blockedAtStructure('T-002')], {
      config: pipelineTestConfig(),
      size: { columns: 80, rows: 24 },
    });

    harnesses.push(h);
    const findings = [1, 2, 3, 4, 5].map(n => `${n}. low, src/${n}.ts: rename it`);
    h.writeTaskFile('T-002', 'structure.md', ['# Structure', '', '## Findings', ...findings].join('\n'));
    await h.start();

    await h.press('j', 'k');
    await h.type('keep the module whole');

    expect(h.frame()).toContain('5. low, src/5.ts: rename it');
    expect(h.frame()).toContain('> keep the module whole');
  });

  it('resumes a blocked task with the text on enter', async () => {
    const h = await started([running, blockedAtStructure('T-002')]);

    await h.press('j', 'k');
    await h.type('keep the module whole');
    await h.press(KEYS.enter);

    expect(h.app.resume).toHaveBeenCalledExactlyOnceWith('T-002', { text: 'keep the module whole' });
    expect(h.app.say).not.toHaveBeenCalled();
    expect(h.frame()).toContain('Sent to T-002 and resumed it.');
  });

  it('keeps the draft when the resume fails', async () => {
    const h = await started([running, blockedAtStructure('T-002')]);

    h.app.resume.mockImplementation(() => {
      throw new FactoryError('the driver did not start');
    });

    await h.press('j', 'k');
    await h.type('keep the module whole');
    await h.press(KEYS.enter);

    expect(h.statusRow().trim()).toBe('the driver did not start');
    expect(h.frame()).toContain('> keep the module whole');
  });

  it('resumes a paused task with the text after m', async () => {
    const h = await started([taskView('T-001', { status: 'paused', stage: 'plan' })]);
    expect(h.frame()).toContain('> m: say what to change, then resume');

    await h.press('m');
    await h.type('smaller steps');
    await h.press(KEYS.enter);

    expect(h.app.resume).toHaveBeenCalledExactlyOnceWith('T-001', { text: 'smaller steps' });
    expect(h.app.say).not.toHaveBeenCalled();
  });

  it('replies to a gate after m', async () => {
    const h = await started([taskView('T-001', { status: 'awaiting_gate', stage: 'plan' })]);

    await h.press('m');
    await h.type('pick redis');
    await h.press(KEYS.enter);

    expect(h.app.reply).toHaveBeenCalledWith('T-001', 'pick redis', 'tui');
    expect(h.app.say).not.toHaveBeenCalled();
  });

  it('says to a running task after m without resuming it', async () => {
    const h = await started([running]);

    await h.press('m');
    await h.type('smaller steps');
    await h.press(KEYS.enter);

    expect(h.app.say).toHaveBeenCalledWith('T-001', 'smaller steps');
    expect(h.app.resume).not.toHaveBeenCalled();
  });

  it('keeps letters as text while focused, so list keys do nothing', async () => {
    const h = await started([running]);

    await h.press('m');
    await h.type('quit');

    expect(h.frame()).toContain('> quit');
    expect(h.frame()).toContain('esc leave prompt');
  });
});

describe('enter in the dashboard prompt', () => {
  const running = taskView('T-001', { status: 'running', stage: 'structure' });

  it.each([
    { status: 'blocked', focusKeys: ['j', 'k'] },
    { status: 'failed', focusKeys: ['j', 'k'] },
    { status: 'running', focusKeys: ['m'] },
    { status: 'awaiting_gate', focusKeys: ['m'] },
  ] as const)('opens a $status task when the prompt is empty', async ({ status, focusKeys }) => {
    const h = await started([running, taskView('T-002', { status, stage: 'structure' })]);
    await h.press(...focusKeys);
    expect(h.footerRow()).toContain('esc leave prompt');

    await h.press(KEYS.enter);

    expect(h.tabCue()).toBe('tabs');
    expect(h.app.say).not.toHaveBeenCalled();
    expect(h.app.reply).not.toHaveBeenCalled();
    expect(h.app.resume).not.toHaveBeenCalled();
  });

  it('opens the task when the prompt holds only spaces', async () => {
    const h = await started([running, blockedAtStructure('T-002')]);
    await h.press('j', 'k');
    await h.press(' ', ' ');
    expect(h.footerRow()).toContain('enter open');

    await h.press(KEYS.enter);

    expect(h.tabCue()).toBe('tabs');
    expect(h.app.say).not.toHaveBeenCalled();
  });

  it('sends typed text and stays on the list', async () => {
    const h = await started([running, blockedAtStructure('T-002')]);
    await h.press('j', 'k');
    await h.type('keep the module whole');

    await h.press(KEYS.enter);

    expect(h.app.resume).toHaveBeenCalledExactlyOnceWith('T-002', { text: 'keep the module whole' });
    expect(h.tabCue()).toBeUndefined();
  });

  it.each(['running', 'awaiting_gate', 'done'] as const)('shows the same four keys for a %s task', async status => {
    const h = await started([taskView('T-001', { status, stage: 'structure' })]);

    expect(h.footerRow().trimEnd()).toBe('enter open  m message  a approve  ? help');
  });

  it('ignores t in the list', async () => {
    const h = await started([running]);
    const before = h.frame();

    await h.press('t');

    expect(h.frame()).toBe(before);
  });

  it('names what enter does in the footer', async () => {
    const h = await started([running, blockedAtStructure('T-002')]);
    await h.press('j', 'k');
    expect(h.footerRow().trimEnd()).toBe('enter open  up/down move  esc leave prompt  ctrl+p resume');

    await h.type('smaller steps');

    expect(h.footerRow().trimEnd()).toBe('enter send and resume  up/down move  esc leave prompt  ctrl+p resume');
  });
});

describe('dashboard prompt with stderr evidence', () => {
  it('shows the last stderr lines of a failed command run', async () => {
    const view = taskView('T-001', { status: 'failed', stage: 'pr', runs: [PR_RUN], note: 'pr exited 1' });
    const lines = [1, 2, 3, 4, 5, 6, 7, 8].map(n => stderrLine(`stderr ${n}`));

    const h = await started([view], harness => {
      harness.writeRawRunLog('T-001', PR_RUN, [JSON.stringify({ stream: 'stdout', text: 'out' }), ...lines]);
    });

    expect(h.frame()).toContain('Last stderr');
    expect(h.frame()).toContain('stderr 8');
    expect(h.frame()).toContain('stderr 4');
    expect(h.frame()).not.toContain('stderr 3');
  });
});
