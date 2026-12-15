import { describe, expect, it } from 'vitest';

import { BOARDS_NOT_PUBLISHED } from '../../tasks/gate-questions.js';
import type { InboxEvent } from '../../tasks/task-state.js';
import { agentRun, taskView, tuiTestConfig } from '../../testing/fake-factory-app.js';
import { ShippedConfig } from '../../testing/shipped-config.js';
import { taskViewLayout } from '../screen-layout.js';
import { lineText } from '../text/styled-text.js';
import {
  artifactLines,
  buildArtifactsSummary,
  buildDecisions,
  buildTaskViewModel,
  dedupeArtifacts,
  findArtifacts,
  overviewCards,
  textTabLines,
  type ArtifactsSummary,
  type TaskViewSources,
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

describe('findArtifacts', () => {
  it('finds claude.ai artifact links only, labelled by the text before them or the source', () => {
    const artifacts = findArtifacts([
      { source: 'design.md', text: 'Design canvas (approved): https://claude.ai/artifact/K8oZ\nSee https://example.com/doc.' },
      { source: 'pr reply', text: 'Opened https://github.com/acme/app/pull/12.' },
      { source: 'review.md', text: 'https://claude.ai/code/artifact/abc-123 and again https://claude.ai/artifact/K8oZ' },
    ]);

    expect(artifacts).toEqual([
      { label: 'Design canvas (approved)', url: 'https://claude.ai/artifact/K8oZ' },
      { label: 'review.md', url: 'https://claude.ai/code/artifact/abc-123' },
    ]);
  });
});

describe('dedupeArtifacts', () => {
  it('keeps the first of two equal URLs in order', () => {
    const artifacts = dedupeArtifacts([
      { label: 'first', url: 'https://a.dev' },
      { label: 'other', url: 'https://b.dev' },
      { label: 'second', url: 'https://a.dev' },
    ]);

    expect(artifacts).toEqual([
      { label: 'first', url: 'https://a.dev' },
      { label: 'other', url: 'https://b.dev' },
    ]);
  });
});

describe('buildDecisions', () => {
  it('lists approvals and gate replies, then decisions.md entries', () => {
    const decisions = buildDecisions(EVENTS, ['# Decisions', '- Tabs, not a modal (designer)', 'not a list line']);

    expect(decisions).toEqual(['Approved plan (you)', 'Replied at design: Use tabs. (you)', 'Tabs, not a modal (designer)']);
  });
});


describe('buildArtifactsSummary', () => {
  const base = { branch: 'factory/T-001', facts: [], canvasUrl: undefined, taskDir: '/repo/.factory/tasks/T-001', files: [], agentTexts: [], runLogLinks: [] };

  it('finds the PR in run logs with its state and puts it first among the links', () => {
    const summary = buildArtifactsSummary({
      ...base,
      files: [{ name: 'design.md', lines: ['Design canvas: https://claude.ai/artifact/abc'] }],
      runLogLinks: ['Creating pull request for factory/T-001 into main', 'https://github.com/acme/app/pull/6'],
    });

    expect(summary.pullRequest).toEqual({ number: 6, url: 'https://github.com/acme/app/pull/6', state: 'open' });
    expect(summary.designFiles).toEqual([{ label: 'design.md', url: 'file:///repo/.factory/tasks/T-001/design.md' }]);
    expect(summary.links.map((link) => link.url)).toEqual(['https://github.com/acme/app/pull/6', 'https://claude.ai/artifact/abc']);
  });

  it('takes a PR from an agent reply and lists no PR twice', () => {
    const summary = buildArtifactsSummary({
      ...base,
      agentTexts: [{ source: 'planner reply', text: 'Opened https://github.com/a/b/pull/3.' }],
    });

    expect(summary.pullRequest?.number).toBe(3);
    expect(summary.links).toEqual([{ label: 'pull request', url: 'https://github.com/a/b/pull/3' }]);
  });
});

describe('artifactLines', () => {
  const summary: ArtifactsSummary = {
    pullRequest: { number: 6, url: 'https://github.com/acme/app/pull/6', state: 'open' },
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
    expect(lines[0]?.spans.find((piece) => piece.text === '#6')).toMatchObject({ tone: 'cyan', url: summary.links[0]?.url });
    expect(lines[2]?.spans.find((piece) => piece.text === 'design.md')?.url).toBe('file:///t/design.md');
  });

  it('shows no state word when the state is unknown', () => {
    const { lines } = artifactLines({ ...summary, pullRequest: { ...summary.pullRequest!, state: undefined } }, 60);

    expect(lineText(lines[0]!)).toBe('PR      #6');
  });

  it('shows the branch and No links yet. only when there is no PR, design file or link', () => {
    const { lines, selectableRows } = artifactLines({ pullRequest: undefined, branch: 'factory/T-001', facts: [], designFiles: [], links: [] }, 60);

    expect(lines.map(lineText)).toEqual(['branch  factory/T-001', 'No links yet.']);
    expect(selectableRows).toEqual([]);
  });

  it('shows the task facts after the links', () => {
    const facts = [
      { label: 'size', value: 'small (set by --size)' },
      { label: 'session', value: 'fac T-001 plan (planner) (sid-1)' },
    ];
    const { lines, selectableRows } = artifactLines({ ...summary, facts }, 60);

    expect(lines.map(lineText).slice(-2)).toEqual(['size    small (set by --size)', 'session fac T-001 plan (planner) (sid-1)']);
    expect(selectableRows).toEqual([0, 3]);
  });

  it('wraps a long branch instead of cutting it', () => {
    const branch = `factory/T-005-${'x'.repeat(40)}`;
    const { lines } = artifactLines({ pullRequest: undefined, branch, facts: [], designFiles: [], links: [] }, 30);

    expect(lines.every((line) => lineText(line).length <= 30)).toBe(true);
    expect(lines.map((line) => lineText(line).trim()).join('')).toContain(branch.replace('branch', ''));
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
      ...overrides,
    };
  }

  it('builds the header, the raw brief and the stage persona', () => {
    const model = buildTaskViewModel(sources());

    expect(model.header.status).toBe('waiting on you');
    expect(model.brief).toEqual(['# Tabs', '', 'Add tabs.']);
    expect(model.stagePersona).toBe('designer (claude)');
  });

  it('builds the header and the stage persona of an onboard task from the onboarding workflow', () => {
    const config = { ...tuiTestConfig(), personas: ShippedConfig.load().personas };
    const view = taskView('T-002', { status: 'awaiting_gate', stage: 'onboard', kind: 'onboard' });

    const model = buildTaskViewModel(sources({ view, config }));

    expect(model.header.stages.map((stage) => stage.name)).toEqual(['onboard', 'apply', 'cleanup']);
    expect(model.header.note.text).toBe('onboard: review onboarding');
    expect(model.stagePersona).toBe('onboarder (claude)');
  });

  it('collects the PR from agent replies and links from files', () => {
    const runChats = [{ run: PLAN_RUN, items: [{ kind: 'text' as const, text: 'PR: https://github.com/a/b/pull/3' }] }];

    const { artifacts } = buildTaskViewModel(sources({ runChats }));

    expect(artifacts.pullRequest?.number).toBe(3);
    expect(artifacts.links.map((artifact) => artifact.url)).toEqual(['https://github.com/a/b/pull/3', 'https://claude.ai/artifact/abc']);
    expect(artifacts.designFiles.map((file) => file.label)).toEqual(['design.md']);
  });

  it('puts the size with its source and the latest agent session in the task facts', () => {
    const runs = [{ ...PLAN_RUN, sessionId: 'sid-1' }];
    const view = taskView('T-001', { status: 'running', stage: 'design', size: { value: 'small', source: 'given' }, runs });

    expect(buildTaskViewModel(sources({ view })).artifacts.facts).toEqual([
      { label: 'size', value: 'small (set by --size)' },
      { label: 'session', value: 'fac T-001 plan (planner) (sid-1)' },
    ]);
  });

  it('shows a dash for an unsized task and no session row before the first agent session', () => {
    expect(buildTaskViewModel(sources()).artifacts.facts).toEqual([{ label: 'size', value: '-' }]);
  });

  it('folds the chat into blocks', () => {
    const kinds = buildTaskViewModel(sources()).chat.map((block) => block.kind);

    expect(kinds[0]).toBe('divider');
    expect(kinds).toContain('tools');
  });

  it('lists the recorded canvas first and once', () => {
    const view = taskView('T-001', { status: 'awaiting_gate', stage: 'design', artifactUrl: 'https://claude.ai/artifact/abc' });

    expect(buildTaskViewModel(sources({ view, runChats: [] })).artifacts.links).toEqual([
      { label: 'design canvas', url: 'https://claude.ai/artifact/abc' },
    ]);
  });

  it('lists a recorded canvas outside claude.ai', () => {
    const view = taskView('T-001', { status: 'awaiting_gate', stage: 'design', artifactUrl: 'https://example.dev/canvas' });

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
});

describe('overviewCards', () => {
  const layout = taskViewLayout({ rows: 40, columns: 100, fileNames: [], decisionCount: 1, artifactRows: 2, notice: false }).overview;

  it('renders the brief as markdown and marks decisions with a green +', () => {
    const model = buildTaskViewModel({
      view: taskView('T-001', { status: 'running' }),
      config: tuiTestConfig(),
      files: [{ name: 'brief.md', lines: ['# Tabs'] }],
      events: [{ type: 'approve', stage: 'plan', at: '2026-01-01T11:00:00.000Z' }],
      runChats: [],
      runLogLinks: [],
      taskDir: '/t',
    });

    const cards = overviewCards(model, layout, artifactLines(model.artifacts, layout.artifactsWidth));

    expect(cards.brief.map(lineText)).toEqual(['Tabs']);
    expect(cards.decisions.map(lineText)).toEqual(['+ Approved plan (you)']);
    expect(cards.decisions[0]?.spans[0]).toMatchObject({ text: '+', tone: 'green' });
    expect(cards.liveChat.map(lineText).join('\n')).toContain('approved plan');
  });

  it('shows the empty texts', () => {
    const model = buildTaskViewModel({
      view: taskView('T-001', { status: 'running' }),
      config: tuiTestConfig(),
      files: [],
      events: [],
      runChats: [],
      runLogLinks: [],
      taskDir: '/t',
    });

    const cards = overviewCards(model, layout, artifactLines(model.artifacts, layout.artifactsWidth));

    expect(cards.brief.map(lineText)).toEqual(['No brief.md yet.']);
    expect(cards.decisions.map(lineText)).toEqual(['None yet.']);
    expect(cards.liveChat.map(lineText)).toEqual(['Nothing said yet.']);
  });
});

describe('textTabLines', () => {
  const layout = taskViewLayout({ rows: 40, columns: 84, fileNames: ['brief.md', 'plan.md'], decisionCount: 0, artifactRows: 1, notice: false });
  const content = {
    chat: [],
    files: [
      { name: 'brief.md', lines: ['# Brief body'] },
      { name: 'plan.md', lines: ['aaa bbb'] },
    ],
    logTitle: 'Log: plan (r1)',
    logLines: ['started'],
  };

  it('renders Brief and the selected file as markdown', () => {
    expect(textTabLines({ ...INITIAL_VIEW, tab: 'brief' }, content, layout).map(lineText)).toEqual(['Brief body']);
    expect(textTabLines({ ...INITIAL_VIEW, tab: 'files', file: 1 }, content, layout).map(lineText)).toEqual(['aaa bbb']);
    expect(textTabLines({ ...INITIAL_VIEW, tab: 'overview' }, content, layout)).toEqual([]);
  });

  it('heads the log with its title and shows nothing when there is no output', () => {
    const lines = textTabLines({ ...INITIAL_VIEW, tab: 'log' }, content, layout);

    expect(lines.map(lineText)).toEqual(['Log: plan (r1)', 'started']);
    expect(lines[0]?.spans[0]?.tone).toBe('dim');
    expect(textTabLines({ ...INITIAL_VIEW, tab: 'log' }, { ...content, logLines: [] }, layout)).toEqual([]);
  });
});
