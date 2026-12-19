import { describe, expect, it } from 'vitest';

import type { TaskView } from '../../engine/engine-contracts.js';
import type { GateQuestions } from '../../tasks/gate-questions.js';
import type { ChangeSize } from '../../views/change-size.js';
import type { TaskArtifacts } from '../../views/task-artifacts.js';

import { agentRun, taskView, type TaskViewOptions } from '../../testing/fake-factory-app.js';
import { GateFixture } from '../../testing/gate-fixture.js';
import { lineAt } from '../../testing/line-at.js';
import { brainstormNote } from '../../views/brainstorm-text.js';
import { dashboardRows } from '../../views/task-order.js';
import { gatePanelLines } from '../gate-panel/gate-panel-lines.js';
import { initialGatePanel } from '../gate-panel/gate-panel-state.js';
import { EMPTY_EDITOR } from '../line-editor.js';
import { lineText } from '../text/styled-text.js';
import { detailPaneLines, type DetailPaneRequest, type PaneInternals } from './detail-pane-lines.js';

const NOW = new Date('2026-01-01T10:32:00.000Z');
const PR_URL = 'https://github.com/acme/app/pull/6';
const NO_ARTIFACTS: TaskArtifacts = { pullRequest: undefined, links: [] };

const FINDINGS = [
  '1. high, src/a.ts: a long finding about the structure',
  '2. medium, src/b.ts',
  '3. low',
  '4. low',
  '5. low',
];

const INTERNALS: PaneInternals = {
  resumeCommand: 'cd /repo && claude --resume abc',
  files: ['brief.md', 'plan.md'],
  nextFile: 'brief.md',
};

function viewAt(status: TaskView['task']['status'], stage: string): TaskView {
  const runs = [agentRun('r1', { stage, persona: 'agent', startedAt: '2026-01-01T10:05:00.000Z' })];

  return taskView('T-001', { status, stage, runs, size: { value: 'medium', source: 'given' } });
}

function request(
  overrides: Partial<DetailPaneRequest> & Pick<DetailPaneRequest, 'attention' | 'view'>
): DetailPaneRequest {
  return {
    prompt: { draft: EMPTY_EDITOR, focused: false, focusKey: 'm' },
    changeSize: undefined,
    decisions: [],
    artifacts: NO_ARTIFACTS,
    gatePanel: [],
    now: NOW,
    internals: undefined,
    queue: {},
    openKey: 'enter',
    briefLead: '',
    briefReply: undefined,
    width: 80,
    height: 40,
    ...overrides,
  };
}

function texts(paneRequest: DetailPaneRequest): string[] {
  return detailPaneLines(paneRequest).lines.map(lineText);
}

const NO_CHANGES: ChangeSize = {
  committed: { files: 0, insertions: 0, deletions: 0 },
  uncommitted: { files: 0, insertions: 0, deletions: 0 },
};

const LONG_TITLE =
  'TUI dashboard: show the summary of the brief for a task that has not started, so the pane says what it is';

const LEAD = 'Selecting a task that has not started leaves the pane empty.';
const LONG_LEAD = Array.from({ length: 120 }, (_, index) => `word${index}`).join(' ');
const HINT = 'enter: open the task; its Brief tab shows the whole brief';
const PROMPT = '> m: update the brief; does not start the task';
const RESUME_PROMPT = '> m: say what to change, then resume';

function titled(view: TaskView, title: string): TaskView {
  return { ...view, task: { ...view.task, title } };
}

/** The request App builds for a task third in the queue, behind T-001 and T-002. */
function queuedRequest(
  options: Pick<TaskViewOptions, 'briefChat' | 'dependsOn' | 'hold' | 'kind'> = {},
  overrides: Partial<DetailPaneRequest> = {}
): DetailPaneRequest {
  const view = titled(taskView('T-003', { status: 'ready', stage: 'intake', queueRank: 'a2', ...options }), LONG_TITLE);

  const ahead = [
    taskView('T-001', { status: 'ready', queueRank: 'a0' }),
    taskView('T-002', { status: 'ready', queueRank: 'a1' }),
  ];

  const queue = dashboardRows([...ahead, view], false).find(row => row.view === view) ?? {};

  return request({ view, attention: { kind: 'none' }, queue, briefLead: LEAD, ...overrides });
}

function pausedRequest(overrides: Partial<DetailPaneRequest> = {}): DetailPaneRequest {
  const runs = [agentRun('r1', { stage: 'plan', persona: 'planner', startedAt: '2026-01-01T10:05:00.000Z' })];
  const view = taskView('T-010', { status: 'paused', stage: 'plan', runs, note: 'paused by user' });

  return request({ view, attention: { kind: 'none' }, changeSize: NO_CHANGES, briefLead: LEAD, ...overrides });
}

/** The request App builds for a task at a gate whose gate.json is valid. */
function gateRequest(gate: GateQuestions, overrides: Partial<DetailPaneRequest> = {}): DetailPaneRequest {
  const panel = gatePanelLines({ gate, state: initialGatePanel(gate), focus: 'none', width: 80 });

  return request({
    view: viewAt('awaiting_gate', gate.stage),
    attention: { kind: 'gate', stage: gate.stage, gate },
    gatePanel: panel.lines,
    ...overrides,
  });
}

const STATES: Record<string, DetailPaneRequest> = {
  'blocked by structure review': request({
    view: viewAt('blocked', 'structure'),
    attention: {
      kind: 'stopped',
      status: 'blocked',
      stage: 'structure',
      loops: 3,
      reason: 'structure failed (failed 3 times)',
      evidence: { kind: 'findings', files: [{ file: 'structure.md', lines: FINDINGS }] },
    },
  }),
  'blocked with findings in two files': request({
    view: viewAt('blocked', 'taste'),
    attention: {
      kind: 'stopped',
      status: 'blocked',
      stage: 'taste',
      loops: 1,
      reason: 'taste failed (failed 2 times)',
      evidence: {
        kind: 'findings',
        files: [
          { file: 'salt.md', lines: ['1. high, soup: far too much salt in the first spoonful'] },
          { file: 'heat.md', lines: ['1. low, soup: lukewarm', '2. low, bread: cold'] },
        ],
      },
    },
  }),
  'blocked by rebase conflict': request({
    view: viewAt('blocked', 'merge'),
    attention: {
      kind: 'stopped',
      status: 'blocked',
      stage: 'merge',
      loops: 1,
      reason: 'merge failed (failed 2 times)',
      evidence: { kind: 'conflicts', files: ['src/tui/dashboard/very/long/path/to/a/conflicting-file.ts', 'src/b.ts'] },
    },
  }),
  'awaiting a gate with questions': gateRequest(GateFixture.validGate('plan'), {
    decisions: ['Approved intake (TUI)'],
  }),
  running: request({ view: viewAt('running', 'build'), attention: { kind: 'none' } }),
  'done with a merged PR': request({
    view: viewAt('done', 'cleanup'),
    attention: { kind: 'none' },
    artifacts: {
      pullRequest: { number: 6, url: PR_URL, state: 'merged' },
      links: [
        { label: 'pull request', url: PR_URL },
        { label: 'design canvas', url: 'https://claude.ai/artifact/canvas-with-a-long-identifier' },
      ],
    },
  }),
  'prompt focused': request({
    view: viewAt('failed', 'pr'),
    attention: {
      kind: 'stopped',
      status: 'failed',
      stage: 'pr',
      loops: 0,
      reason: 'pr failed',
      evidence: { kind: 'stderr', lines: ['fatal: no remote'] },
    },
    prompt: { draft: { text: 'push to the fork instead' }, focused: true, focusKey: 'm' },
    changeSize: {
      committed: { files: 12, insertions: 340, deletions: 80 },
      uncommitted: { files: 3, insertions: 25, deletions: 4 },
    },
    internals: INTERNALS,
  }),
  'waiting and held in the queue': queuedRequest(
    { dependsOn: ['T-001', 'T-002'], hold: { source: 'skill', reason: 'waits for the design of the pane' } },
    { briefLead: LONG_LEAD, height: 20 }
  ),
  'paused with nothing built': pausedRequest({ briefLead: LONG_LEAD, height: 20 }),
  'waiting for a cancelled task': request({
    view: viewAt('awaiting_tasks', 'merge'),
    attention: { kind: 'dependencies', waitsFor: ['T-002', 'T-003'], ended: { cancelled: ['T-003'], split: [] } },
  }),
};

const NARROW_GATE = GateFixture.validGate('plan');

const NARROW_PANEL = gatePanelLines({
  gate: NARROW_GATE,
  state: initialGatePanel(NARROW_GATE),
  focus: 'none',
  width: 40,
}).lines;

describe('the prompt line', () => {
  const unread: DetailPaneRequest = request({
    view: viewAt('awaiting_gate', 'plan'),
    attention: { kind: 'gate-unread', stage: 'plan', problem: 'gate.json is missing', note: 'Read plan.md.' },
  });

  it.each([
    {
      name: 'a blocked task',
      state: STATES['blocked by structure review'],
      hint: '> m: say what to change, then resume',
    },
    {
      name: 'a gate with questions',
      state: STATES['awaiting a gate with questions'],
      hint: '> m: reply to the gate and move the task on',
    },
    {
      name: 'a gate with no questions',
      state: gateRequest({ ...GateFixture.validGate('plan'), questions: [] }),
      hint: '> m: reply to the gate and move the task on',
    },
    { name: 'a gate without gate.json', state: unread, hint: '> m: reply to the gate and move the task on' },
    { name: 'a running task', state: STATES.running, hint: '> m: message the running agent' },
    { name: 'a queued task', state: STATES['waiting and held in the queue'], hint: PROMPT },
    { name: 'a paused task with nothing built', state: STATES['paused with nothing built'], hint: RESUME_PROMPT },
  ])('says which line holds the prompt of $name', ({ state, hint }) => {
    const { lines, promptIndex } = detailPaneLines(state as DetailPaneRequest);

    expect(lineText(lineAt(lines, promptIndex ?? -1))).toBe(hint);
  });

  it.each([
    ['queued onboard', queuedRequest({ kind: 'onboard' })],
    ['done', STATES['done with a merged PR']],
  ])('is nowhere for a %s task', (_name, state) => {
    expect(detailPaneLines(state as DetailPaneRequest).promptIndex).toBeUndefined();
  });

  it.each([
    { name: 'a gate', state: unread, hint: '>  reply to the gate and move the task on' },
    { name: 'a running task', state: STATES.running, hint: '>  ' },
  ])('says what a message to $name does while the focused prompt is empty', ({ state, hint }) => {
    const prompt = { draft: EMPTY_EDITOR, focused: true, focusKey: 'm' };
    const { lines, promptIndex } = detailPaneLines({ ...(state as DetailPaneRequest), prompt });

    expect(lineText(lineAt(lines, promptIndex ?? -1))).toBe(hint);
  });

  it('wraps a long draft under the attention text and names its last row', () => {
    const draft = { text: 'one two three four five six' };
    const prompt = { draft, focused: true, focusKey: 'm' };
    const running = STATES.running as DetailPaneRequest;

    const { lines, promptIndex } = detailPaneLines({ ...running, prompt, width: 20 });

    expect(lines.slice(0, 2).map(lineText)).toEqual(['> one two three', '  four five six ']);
    expect(promptIndex).toBe(1);
    expect(lineText(lineAt(lines, 2))).toBe('');
  });

  it('gives a long draft at most half of the pane and shows its end', () => {
    const prompt = { draft: { text: 'a\nb\nc\nd\ne' }, focused: false, focusKey: 'm' };
    const running = STATES.running as DetailPaneRequest;

    const { lines, promptIndex } = detailPaneLines({ ...running, prompt, height: 9 });

    expect(lines.slice(0, 4).map(lineText)).toEqual(['^ b', '  c', '  d', '  e']);
    expect(promptIndex).toBe(3);
  });

  it('follows the summary of a gate with no questions without a blank row', () => {
    const lines = texts(gateRequest({ ...GateFixture.validGate('plan'), questions: [] }));

    expect(lines.slice(1, 3)).toEqual([
      'Pick the session store and the export formats.',
      '> m: reply to the gate and move the task on',
    ]);
  });
});

describe('detailPaneLines', () => {
  it('opens a structure block with the stage, the loop count and the findings', () => {
    const lines = texts(STATES['blocked by structure review'] as DetailPaneRequest);

    expect(lines[0]).toBe('Blocked at structure after 3 loops');
    expect(lines[1]).toBe('structure failed (failed 3 times)');
    expect(lines.slice(2, 8)).toEqual(['Findings in structure.md', ...FINDINGS.map(line => `  ${line}`)]);
  });

  it('shows the findings of each file under its own heading', () => {
    const lines = texts(STATES['blocked with findings in two files'] as DetailPaneRequest);

    expect(lines.slice(2, 7)).toEqual([
      'Findings in salt.md',
      '  1. high, soup: far too much salt in the first spoonful',
      'Findings in heat.md',
      '  1. low, soup: lukewarm',
      '  2. low, bread: cold',
    ]);
  });

  it('lists the conflicting files of a rebase conflict', () => {
    const lines = texts(request({ ...(STATES['blocked by rebase conflict'] as DetailPaneRequest) }));

    expect(lines).toContain('Conflicting files');
    expect(lines).toContain('  src/b.ts');
  });

  it('shows the last stderr lines of a failed command', () => {
    const lines = texts(
      request({
        view: viewAt('failed', 'pr'),
        attention: {
          kind: 'stopped',
          status: 'failed',
          stage: 'pr',
          loops: 0,
          reason: 'pr failed',
          evidence: { kind: 'stderr', lines: ['e1', 'e2'] },
        },
      })
    );

    expect(lines.slice(0, 5)).toEqual(['Failed at pr', 'pr failed', 'Last stderr', '  e1', '  e2']);
  });

  it('opens a gate with its panel, then a blank row and the prompt', () => {
    const state = STATES['awaiting a gate with questions'] as DetailPaneRequest;
    const panel = state.gatePanel.map(lineText);

    const lines = texts(state);

    expect(lines.slice(0, panel.length + 2)).toEqual([...panel, '', '> m: reply to the gate and move the task on']);
    expect(lines).toContain('Decisions');
    expect(lines).toContain('+ Approved intake (TUI)');
  });

  it('drops the escape sequences of a decision', () => {
    const decisions = ['\u001B[31mred\u001B[0m'];

    expect(texts(request({ view: viewAt('running', 'build'), attention: { kind: 'none' }, decisions }))).toContain(
      '+ red'
    );
  });

  it('shows no Decisions heading without decisions', () => {
    const lines = texts(request({ view: viewAt('running', 'build'), attention: { kind: 'none' }, decisions: [] }));

    expect(lines).not.toContain('Decisions');
  });

  it('shows a running task as its status line, with no needs-you section', () => {
    const lines = texts(STATES.running as DetailPaneRequest);

    expect(lines).toContain('build  medium  running  27m00s in stage  agent working');
    expect(lines.some(line => /Blocked|Failed|Waiting/.test(line))).toBe(false);
  });

  it('opens a running task with the last line of its note in yellow, above the prompt', () => {
    const view = taskView('T-001', {
      status: 'running',
      note: 'chat failed: x\nwaits for its turn; T-012 runs this stage',
    });

    const { lines, promptIndex } = detailPaneLines(request({ view, attention: { kind: 'none' } }));

    expect(lines.slice(0, 2).map(lineText)).toEqual([
      'waits for its turn; T-012 runs this stage',
      '> m: message the running agent',
    ]);

    expect(lines[0]?.spans[0]?.tone).toBe('yellow');
    expect(promptIndex).toBe(1);
  });

  it('opens a held task with how to talk and how to end, above the talk prompt', () => {
    const run = agentRun('r1', { stage: 'build', persona: 'builder', startedAt: '2026-01-01T10:05:00.000Z' });

    const view = taskView('T-001', {
      status: 'brainstorming',
      stage: 'build',
      runs: [{ ...run, sessionId: 'sess-1' }],
      brainstorm: { held: { next: 'gate', talked: false } },
    });

    const { lines, promptIndex } = detailPaneLines(request({ view, attention: { kind: 'none' }, width: 120 }));

    expect(lines.slice(0, 2).map(lineText)).toEqual([brainstormNote(view.task), '> m: talk with the agent']);
    expect(lines[0]?.spans[0]?.tone).toBe('yellow');
    expect(promptIndex).toBe(1);
  });

  it('opens a held task with no session with the note and no prompt', () => {
    const view = taskView('T-001', {
      status: 'brainstorming',
      stage: 'build',
      brainstorm: { held: { next: 'gate', talked: false } },
    });

    const lines = texts(request({ view, attention: { kind: 'none' }, width: 120 }));

    expect(lines[0]).toBe(brainstormNote(view.task));
    expect(lines.some(line => line.startsWith('> m:'))).toBe(false);
  });

  it.each([
    { name: 'a running task without a note', view: taskView('T-001', { status: 'running' }) },
    { name: 'a paused task with commits', view: viewAt('paused', 'build') },
  ])('opens $name with the prompt', ({ view }) => {
    const { lines } = detailPaneLines(request({ view, attention: { kind: 'none' } }));

    expect(lineText(lineAt(lines, 0))).toMatch(/^> m: (message the running agent|say what to change, then resume)$/);
  });

  it('links the PR of a done task', () => {
    const { lines } = detailPaneLines(STATES['done with a merged PR'] as DetailPaneRequest);
    const spans = lines.flatMap(line => line.spans);

    expect(lines.map(lineText)).toContain('PR        #6 merged');
    expect(spans.find(piece => piece.text === '#6')?.url).toBe(PR_URL);
  });

  it('opens a task that needed no change with the whole note', () => {
    const view = viewAt('done', 'cleanup');
    const noChanges = { by: 'planner', stage: 'plan', reason: 'the export already writes UTC' };
    const note = 'no change needed (planner at plan): the export already writes UTC';
    const done = { ...view, task: { ...view.task, note, noChanges } };

    const { lines } = detailPaneLines(request({ view: done, attention: { kind: 'none' }, width: 44 }));

    expect(lines[0]?.spans[0]).toMatchObject({ text: '+', tone: 'green' });

    expect(lines.slice(0, 4).map(lineText)).toEqual([
      '+ no change needed (planner at plan): the',
      '  export already writes UTC',
      '',
      expect.stringMatching(/^changes/),
    ]);
  });

  it('shows committed and uncommitted changes apart, the uncommitted part in yellow', () => {
    const { lines } = detailPaneLines(STATES['prompt focused'] as DetailPaneRequest);
    const changes = lines.find(line => lineText(line).startsWith('changes'));

    expect(lineText(changes ?? { spans: [] })).toBe('changes   12 files +340 -80 (* 3 files +25 -4 uncommitted)');
    expect(changes?.spans.find(piece => piece.text.includes('uncommitted'))?.tone).toBe('yellow');
  });

  it.each([
    [
      { committed: { files: 0, insertions: 0, deletions: 0 }, uncommitted: { files: 0, insertions: 0, deletions: 0 } },
      'changes   none',
    ],
    [
      { committed: { files: 0, insertions: 0, deletions: 0 }, uncommitted: { files: 1, insertions: 2, deletions: 0 } },
      'changes   nothing committed (* 1 file +2 -0 uncommitted)',
    ],
    [
      { committed: { files: 2, insertions: 5, deletions: 1 }, uncommitted: { files: 0, insertions: 0, deletions: 0 } },
      'changes   2 files +5 -1',
    ],
    [undefined, 'changes   -'],
  ] as [ChangeSize | undefined, string][])('labels the change size %j', (changeSize, expected) => {
    expect(texts(request({ view: viewAt('running', 'build'), attention: { kind: 'none' }, changeSize }))).toContain(
      expected
    );
  });

  it('shows the prompt with its draft and cursor when focused, and a hint when not', () => {
    const focused = texts(STATES['prompt focused'] as DetailPaneRequest);

    const idle = texts(gateRequest(GateFixture.validGate('plan')));
    const done = texts(STATES['done with a merged PR'] as DetailPaneRequest);

    expect(focused).toContain('> push to the fork instead ');
    expect(idle).toContain('> m: reply to the gate and move the task on');
    expect(done.some(line => line.startsWith('> '))).toBe(false);
  });

  it.each([
    { status: 'blocked' as const, focusKey: 'ctrl+o', hint: '> ctrl+o: say what to change, then resume' },
    { status: 'awaiting_gate' as const, focusKey: undefined, hint: '> reply to the gate and move the task on' },
    { status: 'running' as const, focusKey: undefined, hint: '> message the running agent' },
  ])('hints "$hint" at a $status task', ({ status, focusKey, hint }) => {
    const prompt = { draft: EMPTY_EDITOR, focused: false, focusKey };

    expect(texts(request({ view: viewAt(status, 'plan'), attention: { kind: 'none' }, prompt }))).toContain(hint);
  });

  it('shows branch, worktree, session and resume only with internals', () => {
    const hidden = texts(STATES.running as DetailPaneRequest);
    const shown = texts(request({ ...(STATES.running as DetailPaneRequest), internals: INTERNALS }));
    const labels = ['branch', 'worktree', 'session', 'resume', 'files'];

    expect(hidden.filter(line => labels.some(label => line.startsWith(label)))).toEqual([]);
    expect(labels.every(label => shown.some(line => line.startsWith(label)))).toBe(true);
    expect(shown).toContain('files     [brief.md]  plan.md');
  });

  it('marks a stale driver', () => {
    expect(texts(request({ view: viewAt('running', 'build'), attention: { kind: 'stale' } }))[0]).toBe(
      'Stale: no driver is running this task'
    );
  });

  it('names the gate problem when gate.json cannot be read', () => {
    const lines = texts(
      request({
        view: viewAt('awaiting_gate', 'plan'),
        attention: {
          kind: 'gate-unread',
          stage: 'plan',
          problem: 'gate.json is missing',
          note: 'Read plan.md, then approve.',
        },
      })
    );

    expect(lines.slice(0, 3)).toEqual([
      'Waiting at the plan gate',
      'Read plan.md, then approve.',
      'gate.json is missing',
    ]);
  });

  it.each(Object.entries(STATES))('keeps every line of "%s" inside 40 columns', (_name, state) => {
    const gatePanel = state.gatePanel.length === 0 ? [] : NARROW_PANEL;
    const narrow = texts({ ...state, gatePanel, internals: INTERNALS, width: 40 });

    expect(narrow.filter(line => line.length > 40)).toEqual([]);
  });
});

describe('detailPaneLines of a task that has not started', () => {
  it('opens a queued task with its full title, its place, the summary and the hint, then the status line', () => {
    expect(texts(queuedRequest())).toEqual([
      'TUI dashboard: show the summary of the brief for a task that has not started, so',
      'the pane says what it is',
      'number 3 in the queue',
      '',
      LEAD,
      HINT,
      '',
      PROMPT,
      '',
      'intake  -  ready  - in stage',
    ]);
  });

  it.each([
    [{ dependsOn: ['T-001', 'T-002'] }, 'number 3 in the queue; waits for T-001, T-002'],
    [
      { hold: { source: 'skill', reason: 'waits for design' } },
      'number 3 in the queue; held by skill: waits for design',
    ],
    [{ hold: { source: 'cli' } }, 'number 3 in the queue; held by cli'],
    [{ dependsOn: ['T-001'], hold: { source: 'tui' } }, 'number 3 in the queue; waits for T-001; held by tui'],
  ] as [Pick<TaskViewOptions, 'dependsOn' | 'hold'>, string][])(
    'says why a task with %j has not started',
    (options, expected) => {
      expect(texts(queuedRequest(options))[2]).toBe(expected);
    }
  );

  it('opens a paused task with nothing built with its title, its pause note and the summary', () => {
    expect(texts(pausedRequest())).toEqual([
      'Task T-010',
      'paused by user',
      '',
      LEAD,
      HINT,
      '',
      RESUME_PROMPT,
      '',
      'plan  -  paused  27m00s in stage',
    ]);
  });

  it.each([
    { openKey: 'ctrl+o', hint: 'ctrl+o: open the task; its Brief tab shows the whole brief' },
    { openKey: undefined, hint: "The task's Brief tab shows the whole brief" },
  ])('ends the summary of a queued and a paused task with "$hint"', ({ openKey, hint }) => {
    const queued = texts(queuedRequest({}, { openKey }));
    const paused = texts(pausedRequest({ openKey }));

    expect(queued[queued.indexOf(LEAD) + 1]).toBe(hint);
    expect(paused[paused.indexOf(LEAD) + 1]).toBe(hint);
  });

  it('puts each line of a pause note on its own row', () => {
    const view = taskView('T-010', { status: 'paused', note: 'paused by tui\nA message waits for the next run.' });

    expect(texts(pausedRequest({ view })).slice(1, 3)).toEqual(['paused by tui', 'A message waits for the next run.']);
  });

  it('reflows source line breaks in the summary and renders inline markdown without its marks', () => {
    const { lines } = detailPaneLines(queuedRequest({}, { briefLead: 'Run `fac new`\nto add a **queued** task.' }));
    const summary = lines.find(line => lineText(line).startsWith('Run'));

    expect(lineText(summary ?? { spans: [] })).toBe('Run fac new to add a queued task.');
    expect(summary?.spans.find(piece => piece.text === 'fac new')?.tone).toBe('code');
  });

  it.each([14, 11, 10])('cuts a long summary so the pane fits %i rows with everything else visible', height => {
    const lines = texts(queuedRequest({}, { briefLead: LONG_LEAD, height }));
    const hintAt = lines.indexOf(HINT);

    expect(lines).toHaveLength(height);
    expect(lines.slice(0, 3).join(' ')).toBe(`${LONG_TITLE} number 3 in the queue`);
    expect(lines[hintAt - 1]).toMatch(/\.\.\.$/);
    expect(lines.at(-1)).toBe('intake  -  ready  - in stage');
  });

  it('keeps the hint and the status line when no row is left for the summary', () => {
    const lines = texts(queuedRequest({}, { briefLead: LONG_LEAD, height: 9 }));

    expect(lines).toHaveLength(9);
    expect(lines.slice(4)).toEqual([HINT, '', PROMPT, '', 'intake  -  ready  - in stage']);
  });

  it('gives the summary the rows the decisions and internals leave', () => {
    const lines = texts(
      queuedRequest(
        {},
        { briefLead: LONG_LEAD, height: 24, decisions: ['Approved intake (TUI)'], internals: INTERNALS }
      )
    );

    expect(lines).toHaveLength(24);
    expect(lines).toContain('+ Approved intake (TUI)');
    expect(lines.at(-1)).toBe('files     [brief.md]  plan.md');
  });

  it('shows the title and the reason with no summary or hint when the brief has no paragraph', () => {
    expect(texts(pausedRequest({ briefLead: '' }))).toEqual([
      'Task T-010',
      'paused by user',
      '',
      RESUME_PROMPT,
      '',
      'plan  -  paused  27m00s in stage',
    ]);
  });

  it.each([
    ['queued', queuedRequest({}, { changeSize: NO_CHANGES })],
    ['paused', pausedRequest()],
  ])('leaves the changes row out for a %s task', (_name, paneRequest) => {
    expect(texts(paneRequest).some(line => line.startsWith('changes'))).toBe(false);
  });
});

describe('the brief section of a queued task', () => {
  type BriefChat = NonNullable<TaskViewOptions['briefChat']>;

  /** The rows between the summary's hint and the status line. */
  function briefSection(briefChat: BriefChat, overrides: Partial<DetailPaneRequest> = {}): string[] {
    const lines = texts(queuedRequest({ briefChat }, overrides));

    return lines.slice(lines.indexOf(HINT) + 2, -2);
  }

  it.each<{ briefChat: BriefChat; tone: string; expected: string[] }>([
    {
      briefChat: { status: 'waiting', runs: [] },
      tone: 'yellow',
      expected: ['Your message waits for the agent that updates the brief.'],
    },
    { briefChat: { status: 'updating', runs: [] }, tone: 'yellow', expected: ['An agent is updating the brief...'] },
    {
      briefChat: { status: 'failed', runs: [], error: '\u001B[2Jexit 2' },
      tone: 'red',
      expected: ['The brief update failed: exit 2', 'Send a message to try again.'],
    },
  ])('says that the update is $briefChat.status in $tone', ({ briefChat, tone, expected }) => {
    const { lines } = detailPaneLines(queuedRequest({ briefChat }));
    const first = lines.find(line => lineText(line) === expected[0]);

    expect(briefSection(briefChat)).toEqual([...expected, PROMPT]);
    expect(first?.spans.every(piece => piece.tone === tone)).toBe(true);
  });

  it('shows the reply of an idle agent as markdown', () => {
    const briefReply = { persona: 'editor', text: 'Added **SSO**.\nAnything else?' };

    expect(briefSection({ status: 'idle', runs: [] }, { briefReply })).toEqual([
      'editor replied:',
      'Added SSO.',
      'Anything else?',
      PROMPT,
    ]);
  });

  it('shows only the prompt when the agent said nothing', () => {
    expect(briefSection({ status: 'idle', runs: [] })).toEqual([PROMPT]);
  });

  it('cuts a long reply to six rows, and the summary to the rows that leaves', () => {
    const text = Array.from({ length: 9 }, (_, index) => `- point ${index + 1}`).join('\n');
    const reply = { briefReply: { persona: 'editor', text } };
    const idle: BriefChat = { status: 'idle', runs: [] };

    const section = briefSection(idle, reply);
    const pane = detailPaneLines(queuedRequest({ briefChat: idle }, { ...reply, briefLead: LONG_LEAD, height: 20 }));

    expect(section).toHaveLength(8);
    expect(section[6]).toMatch(/point 6\.\.\.$/);
    expect(pane.lines).toHaveLength(20);
    expect(lineText(lineAt(pane.lines, pane.promptIndex ?? -1))).toBe(PROMPT);
  });

  it('keeps the label without its key while the prompt is focused', () => {
    const prompt = { draft: EMPTY_EDITOR, focused: true, focusKey: 'm' };

    expect(texts(queuedRequest({}, { prompt }))).toContain('>  update the brief; does not start the task');
  });
});

describe('detailPaneLines of a paused task that may have work', () => {
  it.each([
    ['committed', { ...NO_CHANGES, committed: { files: 2, insertions: 5, deletions: 1 } }, 'changes   2 files +5 -1'],
    [
      'uncommitted',
      { ...NO_CHANGES, uncommitted: { files: 1, insertions: 2, deletions: 0 } },
      'changes   nothing committed (* 1 file +2 -0 uncommitted)',
    ],
  ] as [string, ChangeSize, string][])(
    'renders one with %s changes as a started task',
    (_name, changeSize, changes) => {
      expect(texts(pausedRequest({ changeSize }))).toEqual([
        RESUME_PROMPT,
        '',
        changes,
        '',
        'plan  -  paused  27m00s in stage',
      ]);
    }
  );

  it('renders one whose change size is unknown as a started task once its worktree was set up', () => {
    expect(texts(pausedRequest({ changeSize: undefined }))).toContain('changes   -');
  });

  it('renders one whose change size is unknown as a started task when a stage ran without a setup command', () => {
    const { view } = pausedRequest();
    const noSetup = { ...view, task: { ...view.task, setupDone: false } };

    expect(texts(pausedRequest({ view: noSetup, changeSize: undefined }))).toContain('changes   -');
  });

  it('renders one paused before its worktree was set up as not started, even with an unknown change size', () => {
    const view = taskView('T-010', { status: 'paused', note: 'paused by cli' });
    const neverSetUp = { ...view, task: { ...view.task, setupDone: false } };

    expect(texts(pausedRequest({ view: neverSetUp, changeSize: undefined })).slice(0, 2)).toEqual([
      'Task T-010',
      'paused by cli',
    ]);
  });
});

describe('detailPaneLines of a started task', () => {
  it.each(['running', 'awaiting_gate', 'blocked', 'failed', 'done'] as const)(
    'ignores the brief of a %s task with no changes',
    status => {
      const base = request({ view: viewAt(status, 'build'), attention: { kind: 'none' }, changeSize: NO_CHANGES });

      expect(texts({ ...base, briefLead: LEAD })).toEqual(texts(base));
      expect(texts(base)).toContain('changes   none');
    }
  );

  it('opens a task that waits for other tasks with their ids', () => {
    const base = request({
      view: viewAt('awaiting_tasks', 'merge'),
      attention: { kind: 'dependencies', waitsFor: ['T-001', 'T-002'], ended: { cancelled: ['T-002'], split: [] } },
    });

    expect(texts(base)[0]).toBe('Waits for T-001, T-002 (cancelled)');
  });

  it('shows how to drop each cancelled dependency', () => {
    const view = viewAt('awaiting_tasks', 'merge');
    const waitsFor = ['T-002', 'T-003', 'T-004'];

    const some = texts(
      request({
        view,
        attention: { kind: 'dependencies', waitsFor, ended: { cancelled: ['T-003', 'T-004'], split: [] } },
      })
    );

    const none = texts(
      request({ view, attention: { kind: 'dependencies', waitsFor, ended: { cancelled: [], split: [] } } })
    );

    expect(some.slice(1, 4)).toEqual([
      'To go on without T-003, T-004, run',
      `  fac queue after ${view.task.id} T-003 --remove`,
      `  fac queue after ${view.task.id} T-004 --remove`,
    ]);

    expect(none.filter(line => line.includes('--remove'))).toEqual([]);
  });

  it('opens a held task with what holds it', () => {
    const base = request({
      view: viewAt('awaiting_tasks', 'merge'),
      attention: { kind: 'held', hold: { taskId: 'T-126', reason: 'conflict' }, stage: 'merge' },
    });

    expect(texts(base)[0]).toBe('Waits for T-126 to merge its conflict fix');
  });

  it('ignores the brief of a ready task between stages', () => {
    const base = request({ view: viewAt('ready', 'build'), attention: { kind: 'none' }, briefLead: LEAD });

    expect(texts(base)[0]).toBe('changes   -');
    expect(texts(base)).not.toContain(LEAD);
  });
});
