import { describe, expect, it } from 'vitest';

import type { InboxEvent } from '../../tasks/task-state.js';
import type { BoardLink } from '../../views/gate-boards.js';
import type { PullRequestRef } from '../../views/pull-request-ref.js';

import { BOARDS_NOT_PUBLISHED } from '../../tasks/gate-questions.js';
import { agentRun, taskView, type TaskViewOptions, tuiTestConfig } from '../../testing/fake-factory-app.js';
import { lineAt } from '../../testing/line-at.js';
import { RunTimes } from '../../testing/run-times.js';
import { ShippedConfig } from '../../testing/shipped-config.js';
import { TastingWorkflow } from '../../testing/tasting-workflow.js';
import { taskPanelBox, taskViewLayout } from '../screen-layout.js';
import { lineText } from '../text/styled-text.js';
import {
  artifactLines,
  type ArtifactsSummary,
  buildArtifactsSummary,
  buildTaskViewModel,
  type TaskViewSources,
  textTabLines,
} from './task-view-model.js';
import { INITIAL_VIEW } from './task-view-state.js';

const PLAN_RUN = agentRun('r1', { stage: 'plan', persona: 'planner', startedAt: '2026-01-01T10:00:00.000Z' });
const DESIGN_RUN = agentRun('r2', { stage: 'design', persona: 'designer', startedAt: '2026-01-01T12:00:00.000Z' });

const EVENTS: InboxEvent[] = [
  { type: 'approve', stage: 'plan', at: '2026-01-01T11:00:00.000Z' },
  { type: 'pause', at: '2026-01-01T11:30:00.000Z' },
  { type: 'message', text: 'Keep it small.', at: '2026-01-01T12:30:00.000Z' },
  { type: 'reply', stage: 'design', text: 'Use tabs.\nNot a modal.', at: '2026-01-01T13:00:00.000Z' },
];

const RUN_CHATS = [
  { run: DESIGN_RUN, items: [{ kind: 'text' as const, text: 'Design ready.' }] },
  {
    run: PLAN_RUN,
    items: [
      { kind: 'tool' as const, text: 'Read brief.md' },
      { kind: 'text' as const, text: 'Plan written.' },
    ],
  },
];

describe('buildArtifactsSummary', () => {
  const base = {
    branch: 'factory/T-001',
    facts: [],
    canvasUrl: undefined,
    ticket: undefined,
    taskDir: '/repo/.factory/tasks/T-001',
    files: [],
    chat: [],
    runLogLinks: [],
    boardLinks: [],
  };

  it('finds the PR in run logs with its state and puts it first among the links', () => {
    const summary = buildArtifactsSummary({
      ...base,
      files: [{ name: 'design.md', lines: ['Design canvas: https://claude.ai/artifact/abc'] }],
      runLogLinks: ['Creating pull request for factory/T-001 into main', 'https://github.com/acme/app/pull/6'],
    });

    expect(summary.pullRequest).toEqual({ number: 6, url: 'https://github.com/acme/app/pull/6', state: 'open' });
    expect(summary.designFiles).toEqual([{ label: 'design.md', url: 'file:///repo/.factory/tasks/T-001/design.md' }]);

    expect(summary.links.map(link => link.url)).toEqual([
      'https://github.com/acme/app/pull/6',
      'https://claude.ai/artifact/abc',
    ]);
  });

  it('takes a PR from an agent reply and lists no PR twice', () => {
    const summary = buildArtifactsSummary({
      ...base,
      chat: [
        {
          kind: 'agent',
          runId: 'r1',
          at: '2026-01-01T10:00:00.000Z',
          stage: 'plan',
          persona: 'planner',
          item: { kind: 'text', text: 'Opened https://github.com/a/b/pull/3.' },
        },
      ],
    });

    expect(summary.pullRequest?.number).toBe(3);
    expect(summary.links).toEqual([{ label: 'pull request', url: 'https://github.com/a/b/pull/3' }]);
  });
});

describe('artifactLines', () => {
  const pullRequest: PullRequestRef = { number: 6, url: 'https://github.com/acme/app/pull/6', state: 'open' };

  const summary: ArtifactsSummary = {
    pullRequest,
    branch: 'factory/T-001',
    facts: [],
    designFiles: [{ label: 'design.md', url: 'file:///t/design.md' }],
    links: [
      { label: 'pull request', url: 'https://github.com/acme/app/pull/6' },
      { label: 'Design canvas', url: 'https://claude.ai/artifact/abc' },
    ],
  };

  it('shows the PR, branch, design files and other links, with the row of each link', () => {
    const { lines, selectableRows } = artifactLines(summary, 60);

    expect(lines.map(lineText)).toEqual([
      'PR      #6 open',
      'branch  factory/T-001',
      'design  design.md',
      'Design canvas  https://claude.ai/artifact/abc',
    ]);

    expect(selectableRows).toEqual([0, 3]);

    expect(lines[0]?.spans.find(piece => piece.text === '#6')).toMatchObject({
      tone: 'cyan',
      url: summary.links[0]?.url,
    });

    expect(lines[2]?.spans.find(piece => piece.text === 'design.md')?.url).toBe('file:///t/design.md');
  });

  it('shows no state word when the state is unknown', () => {
    const { lines } = artifactLines({ ...summary, pullRequest: { ...pullRequest, state: undefined } }, 60);

    expect(lineText(lineAt(lines, 0))).toBe('PR      #6');
  });

  it('shows the branch and No links yet. only when there is no PR, design file or link', () => {
    const { lines, selectableRows } = artifactLines(
      { pullRequest: undefined, branch: 'factory/T-001', facts: [], designFiles: [], links: [] },
      60
    );

    expect(lines.map(lineText)).toEqual(['branch  factory/T-001', 'No links yet.']);
    expect(selectableRows).toEqual([]);
  });

  it('shows the task facts after the links', () => {
    const facts = [
      { label: 'size', value: 'small (set by --size)' },
      { label: 'session', value: 'fac T-001 plan (planner) (sid-1)' },
    ];

    const { lines, selectableRows } = artifactLines({ ...summary, facts }, 60);

    expect(lines.map(lineText).slice(-2)).toEqual([
      'size    small (set by --size)',
      'session fac T-001 plan (planner) (sid-1)',
    ]);

    expect(selectableRows).toEqual([0, 3]);
  });

  it('wraps a long branch instead of cutting it', () => {
    const branch = `factory/T-005-${'x'.repeat(40)}`;
    const { lines } = artifactLines({ pullRequest: undefined, branch, facts: [], designFiles: [], links: [] }, 30);

    expect(lines.every(line => lineText(line).length <= 30)).toBe(true);
    expect(lines.map(line => lineText(line).trim()).join('')).toContain(branch.replace('branch', ''));
  });
});

describe('buildTaskViewModel', () => {
  function sources(overrides: Partial<TaskViewSources> = {}): TaskViewSources {
    return {
      view: taskView('T-001', { status: 'awaiting_gate', stage: 'design' }),
      config: tuiTestConfig(),
      files: [
        { name: 'brief.md', lines: ['# Tabs', '', 'Add tabs.'] },
        { name: 'design.md', lines: ['Design canvas: https://claude.ai/artifact/abc'] },
      ],
      events: EVENTS,
      runChats: RUN_CHATS,
      runLogLinks: [],
      taskDir: '/repo/.factory/tasks/T-001',
      boardLinks: [],
      ...overrides,
    };
  }

  it('builds the header, the raw brief and what the cards derive at draw time', () => {
    const given = sources();
    const model = buildTaskViewModel(given);

    expect(model.header.status).toBe('waiting on you');
    expect(model.brief).toEqual(['# Tabs', '', 'Add tabs.']);
    expect(model.overview).toMatchObject({ view: given.view, events: EVENTS });
  });

  it('builds the header and the Overview sources of an onboard task from the onboarding workflow', () => {
    const config = { ...tuiTestConfig(), personas: ShippedConfig.load().personas };
    const view = taskView('T-002', { status: 'awaiting_gate', stage: 'propose', kind: 'onboard' });

    const model = buildTaskViewModel(sources({ view, config }));

    expect(model.header.stages.map(stage => stage.name)).toEqual([
      'scan',
      'trial-checks',
      'propose',
      'apply',
      'cleanup',
    ]);

    expect(model.header.note?.text).toBe('propose: review onboarding');
    expect(model.overview.config.workflow.stages[0]?.name).toBe('scan');
  });

  it('collects the PR from agent replies and links from files', () => {
    const runChats = [{ run: PLAN_RUN, items: [{ kind: 'text' as const, text: 'PR: https://github.com/a/b/pull/3' }] }];

    const { artifacts } = buildTaskViewModel(sources({ runChats }));

    expect(artifacts.pullRequest?.number).toBe(3);

    expect(artifacts.links.map(artifact => artifact.url)).toEqual([
      'https://github.com/a/b/pull/3',
      'https://claude.ai/artifact/abc',
    ]);

    expect(artifacts.designFiles.map(file => file.label)).toEqual(['design.md']);
  });

  it('puts the size with its source and the latest agent session in the task facts', () => {
    const runs = [{ ...PLAN_RUN, sessionId: 'sid-1' }];

    const view = taskView('T-001', {
      status: 'running',
      stage: 'design',
      size: { value: 'small', source: 'given' },
      runs,
    });

    expect(buildTaskViewModel(sources({ view })).artifacts.facts).toEqual([
      { label: 'size', value: 'small (set by --size)' },
      { label: 'session', value: 'fac T-001 plan (planner) (sid-1)' },
    ]);
  });

  it('puts every scope of the task before the size', () => {
    const view = taskView('T-001', { status: 'running', scopes: ['a', 'a/b', 'c'] });

    expect(buildTaskViewModel(sources({ view })).artifacts.facts).toEqual([
      { label: 'scopes', value: 'a, a/b, c' },
      { label: 'size', value: '-' },
    ]);
  });

  it('shows a dash for an unsized task and no session row before the first agent session', () => {
    expect(buildTaskViewModel(sources()).artifacts.facts).toEqual([{ label: 'size', value: '-' }]);
  });

  it('ends the chat with the failure of the brief update', () => {
    const briefChat = { status: 'failed' as const, runs: [], error: 'exit 2' };
    const view = taskView('T-001', { status: 'ready', briefChat });

    expect(buildTaskViewModel({ ...sources(), view }).chat.at(-1)).toEqual({
      kind: 'failure',
      text: 'The brief update failed: exit 2',
    });
  });

  it('folds the chat into blocks', () => {
    const kinds = buildTaskViewModel(sources()).chat.map(block => block.kind);

    expect(kinds[0]).toBe('divider');
    expect(kinds).toContain('tools');
  });

  it.each<{ name: string; options: Partial<TaskViewOptions>; expected: string[] }>([
    { name: 'each persona whose run is open', options: {}, expected: ['salt', 'sour'] },
    {
      name: 'each persona that answers at a gate',
      options: { status: 'awaiting_gate', driverAlive: true },
      expected: ['salt', 'sour'],
    },
    { name: 'nobody when the driver is stale', options: { stale: true }, expected: [] },
    {
      name: 'nobody during a command',
      options: { stage: 'plate', runs: [RunTimes.run({ stage: 'plate', from: 10 })] },
      expected: [],
    },
  ])('shows as thinking $name', ({ options, expected }) => {
    const runs = [
      RunTimes.run({ stage: 'taste', persona: 'salt', round: 1, from: 10 }),
      RunTimes.run({ stage: 'taste', persona: 'heat', round: 1, from: 10, to: 20 }),
      RunTimes.run({ stage: 'taste', persona: 'sour', round: 1, from: 10 }),
    ];

    const view = taskView('T-001', { status: 'running', stage: 'taste', runs, ...options });

    const { chat } = buildTaskViewModel(sources({ view, config: new TastingWorkflow().config() }));

    expect(chat.flatMap(block => (block.kind === 'thinking' ? [block.name] : []))).toEqual(expected);
  });

  it('lists the recorded canvas first and once', () => {
    const view = taskView('T-001', {
      status: 'awaiting_gate',
      stage: 'design',
      artifactUrl: 'https://claude.ai/artifact/abc',
    });

    expect(buildTaskViewModel(sources({ view, runChats: [] })).artifacts.links).toEqual([
      { label: 'design canvas', url: 'https://claude.ai/artifact/abc' },
    ]);
  });

  it('lists each local board of the gate after the other links', () => {
    const boardLinks: BoardLink[] = [
      { kind: 'board', name: 'direction-dense', url: 'http://localhost:4100/tasks/T-001/boards/direction-dense' },
      { kind: 'board', name: 'states', url: 'http://localhost:4100/tasks/T-001/boards/states' },
    ];

    const { links } = buildTaskViewModel(sources({ boardLinks })).artifacts;

    expect(links.slice(-2)).toEqual([
      { label: 'Board direction-dense', url: boardLinks[0]?.url },
      { label: 'Board states', url: boardLinks[1]?.url },
    ]);
  });

  it('lists a published canvas once', () => {
    const url = 'https://claude.ai/artifact/abc';
    const view = taskView('T-001', { status: 'awaiting_gate', stage: 'design', artifactUrl: url });

    const { links } = buildTaskViewModel(sources({ view, boardLinks: [{ kind: 'canvas', url }] })).artifacts;

    expect(links.filter(link => link.url === url)).toHaveLength(1);
  });

  it('lists the canvas of the gate when no canvas was recorded', () => {
    const url = 'https://claude.ai/artifact/new';

    const { links } = buildTaskViewModel(
      sources({ files: [], runChats: [], boardLinks: [{ kind: 'canvas', url }] })
    ).artifacts;

    expect(links).toEqual([{ label: 'Design canvas', url }]);
  });

  it('lists no board without gate links', () => {
    const { links } = buildTaskViewModel(sources()).artifacts;

    expect(links.filter(link => link.label.startsWith('Board '))).toEqual([]);
  });

  it('lists the ticket the task was made from', () => {
    const ticket = { source: 'Linear', id: 'ENG-123', url: 'https://linear.app/acme/issue/ENG-123' };
    const view = taskView('T-001', { status: 'ready', ticket });

    expect(buildTaskViewModel(sources({ view, files: [], runChats: [] })).artifacts.links).toEqual([
      { label: 'Linear ENG-123', url: ticket.url },
    ]);
  });

  it('lists a recorded canvas outside claude.ai', () => {
    const view = taskView('T-001', {
      status: 'awaiting_gate',
      stage: 'design',
      artifactUrl: 'https://example.dev/canvas',
    });

    expect(buildTaskViewModel(sources({ view, runChats: [] })).artifacts.links[0]).toEqual({
      label: 'design canvas',
      url: 'https://example.dev/canvas',
    });
  });

  it.each([
    [true, BOARDS_NOT_PUBLISHED],
    [false, undefined],
  ])('with boardsUnpublished %s sets the boards notice', (boardsUnpublished, expected) => {
    const view = taskView('T-001', { status: 'awaiting_gate', stage: 'design', boardsUnpublished });

    expect(buildTaskViewModel(sources({ view })).boardsNotice).toBe(expected);
  });

  it('reads decisions.md when present', () => {
    const files = [{ name: 'decisions.md', lines: ['- Ship it (planner)'] }];

    expect(buildTaskViewModel(sources({ files, events: [] })).decisions).toEqual(['Ship it (planner)']);
  });

  it('lists the decision log before the decisions.md lines', () => {
    const files = [{ name: 'decisions.md', lines: ['- Ship it (planner)'] }];

    const events: InboxEvent[] = [
      { type: 'pause', source: 'queue', reason: 'waits for T-012', at: '2026-01-01T09:30:00.000Z' },
    ];

    expect(buildTaskViewModel(sources({ files, events })).decisions).toEqual([
      '2026-01-01 09:30  pause  queue  waits for T-012',
      'Ship it (planner)',
    ]);
  });
});

describe('textTabLines', () => {
  const layout = taskViewLayout({
    panel: taskPanelBox({ rows: 40, columns: 84 }, 3),
    fileNames: ['brief.md', 'plan.md'],
  });

  const content = {
    chat: [],
    files: [
      { name: 'brief.md', lines: ['# Brief body'] },
      { name: 'plan.md', lines: ['aaa bbb'] },
    ],
    logTitle: 'Log: plan (r1)',
    logLines: ['started'],
    toolTimings: [
      { runId: 'r1', stage: 'plan', summary: 'Read brief.md', durationMs: 40 },
      { runId: 'r1', stage: 'plan', summary: 'Bash pnpm test', durationMs: 2400 },
    ],
  };

  it('renders Brief and the selected file as markdown', () => {
    expect(textTabLines({ ...INITIAL_VIEW, tab: 'brief' }, content, layout).map(lineText)).toEqual(['Brief body']);

    expect(textTabLines({ ...INITIAL_VIEW, tab: 'context', file: 1 }, content, layout).map(lineText)).toEqual([
      'aaa bbb',
    ]);

    expect(textTabLines({ ...INITIAL_VIEW, tab: 'overview' }, content, layout)).toEqual([]);
  });

  it('heads the log with its title and shows nothing when there is no output', () => {
    const lines = textTabLines({ ...INITIAL_VIEW, tab: 'log' }, content, layout);

    expect(lines.map(lineText)).toEqual(['Log: plan (r1)', 'started']);
    expect(lines[0]?.spans[0]?.tone).toBe('dim');
    expect(textTabLines({ ...INITIAL_VIEW, tab: 'log' }, { ...content, logLines: [] }, layout)).toEqual([]);
  });

  it('lists the tool calls that match the Timing search', () => {
    const lines = textTabLines({ ...INITIAL_VIEW, tab: 'timing', timingSearch: 'pnpm' }, content, layout);

    expect(lines.map(lineText)).toEqual(['   2.4s  plan  Bash pnpm test']);
  });
});
