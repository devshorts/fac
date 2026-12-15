import { describe, expect, it } from 'vitest';

import { BOARDS_NOT_PUBLISHED } from '../tasks/gate-questions.js';
import type { InboxEvent } from '../tasks/task-state.js';
import { agentRun, taskView, tuiTestConfig } from '../testing/fake-factory-app.js';
import { ShippedConfig } from '../testing/shipped-config.js';
import {
  buildChat,
  buildDecisions,
  buildTaskViewModel,
  chatLines,
  dedupeArtifacts,
  findArtifacts,
  liveChatLines,
  textTabLines,
  wrapLines,
  type TaskViewSources,
} from './task-view-model.js';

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

describe('buildChat', () => {
  it('merges your events and agent turns oldest first, leaving out pause/stop/resume', () => {
    const chat = buildChat(EVENTS, RUN_CHATS);

    expect(chat.map((entry) => (entry.kind === 'you' ? `you ${entry.type}` : `${entry.persona} ${entry.item.text}`))).toEqual([
      'planner Read brief.md',
      'planner Plan written.',
      'you approve',
      'designer Design ready.',
      'you message',
      'you reply',
    ]);
  });

  it('gives a message the stage of the run that was current when it was sent', () => {
    const message = buildChat(EVENTS, RUN_CHATS).find((entry) => entry.kind === 'you' && entry.type === 'message');

    expect(message).toMatchObject({ stage: 'design' });
  });
});

describe('chatLines', () => {
  it('shows a header per event and per run, indented bodies and dim tool calls', () => {
    const lines = chatLines(buildChat(EVENTS, RUN_CHATS), 80);

    expect(lines.map((line) => `${line.tone}|${line.text}`)).toEqual([
      'agent|planner (plan)  2026-01-01 10:00',
      'dim|  tool: Read brief.md',
      'normal|  Plan written.',
      'normal|',
      'you|you approved plan  2026-01-01 11:00',
      'normal|',
      'agent|designer (design)  2026-01-01 12:00',
      'normal|  Design ready.',
      'normal|',
      'you|you said at design  2026-01-01 12:30',
      'normal|  Keep it small.',
      'normal|',
      'you|you replied at design  2026-01-01 13:00',
      'normal|  Use tabs.',
      'normal|  Not a modal.',
    ]);
  });

  it('wraps long text inside the indent', () => {
    const chat = buildChat([], [{ run: PLAN_RUN, items: [{ kind: 'text', text: 'aaaa bbbb cccc' }] }]);

    expect(chatLines(chat, 10).slice(1).map((line) => line.text)).toEqual(['  aaaa', '  bbbb', '  cccc']);
  });
});

describe('liveChatLines', () => {
  it('shows the last entries as one line each', () => {
    expect(liveChatLines(buildChat(EVENTS, RUN_CHATS), 3).map((line) => line.text)).toEqual([
      'designer: Design ready.',
      'you: Keep it small.',
      'you: Use tabs.',
    ]);
  });
});

describe('findArtifacts', () => {
  it('finds artifact and pull request links, labelled by the text before them or the source', () => {
    const artifacts = findArtifacts([
      { source: 'design.md', text: 'Design canvas (approved): https://claude.ai/artifact/K8oZ\nSee https://example.com/doc.' },
      { source: 'pr reply', text: 'Opened https://github.com/acme/app/pull/12.' },
      { source: 'review.md', text: 'https://claude.ai/code/artifact/abc-123 and again https://claude.ai/artifact/K8oZ' },
    ]);

    expect(artifacts).toEqual([
      { label: 'Design canvas (approved)', url: 'https://claude.ai/artifact/K8oZ' },
      { label: 'pull request', url: 'https://github.com/acme/app/pull/12' },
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

describe('wrapLines', () => {
  it('breaks at spaces, hard-breaks long words and keeps short lines', () => {
    expect(wrapLines(['short', 'aaa bbb ccc', 'xxxxxxxxxx', ''], 7)).toEqual(['short', 'aaa bbb', 'ccc', 'xxxxxxx', 'xxx', '']);
  });
});

describe('buildTaskViewModel', () => {
  function sources(overrides: Partial<TaskViewSources> = {}): TaskViewSources {
    return {
      view: taskView('T-001', { status: 'awaiting_gate', stage: 'design' }),
      config: tuiTestConfig(),
      files: [
        { name: 'brief.md', lines: ['# Tabs', '', 'Add tabs.', 'Second line.', 'Third line.'] },
        { name: 'design.md', lines: ['Design canvas: https://claude.ai/artifact/abc'] },
      ],
      events: EVENTS,
      runChats: RUN_CHATS,
      width: 80,
      ...overrides,
    };
  }

  it('fills the header of an onboard task from the onboarding workflow', () => {
    const config = { ...tuiTestConfig(), personas: ShippedConfig.load().personas };
    const view = taskView('T-002', { status: 'awaiting_gate', stage: 'onboard', kind: 'onboard' });

    expect(buildTaskViewModel(sources({ view, config })).header).toMatchObject({
      facts: 'stage onboard  size -  status awaiting_gate  persona onboarder (claude)',
      waiting: 'review onboarding',
    });
  });

  it('fills the header with the stage persona, runner and waiting text', () => {
    expect(buildTaskViewModel(sources()).header).toEqual({
      title: 'T-001  Task T-001',
      facts: 'stage design  size -  status awaiting_gate  persona designer (claude)',
      session: undefined,
      waiting: 'review design',
    });
  });

  it('names the latest agent session in the header', () => {
    const run = { ...agentRun('r1', { stage: 'plan', persona: 'planner', startedAt: '2026-01-01T10:00:00.000Z' }), sessionId: 'sid-1' };
    const view = taskView('T-001', { status: 'running', stage: 'design', runs: [run] });

    expect(buildTaskViewModel(sources({ view })).header.session).toBe('session fac T-001 plan (planner) (sid-1)');
  });

  it('puts the size and its source after the stage in the header', () => {
    const view = taskView('T-001', { status: 'running', stage: 'design', size: { value: 'small', source: 'given' } });

    expect(buildTaskViewModel(sources({ view })).header.facts).toContain('stage design  size small (set by --size)  status');
  });

  it('previews the first three non-empty brief lines', () => {
    expect(buildTaskViewModel(sources()).briefPreview).toEqual(['# Tabs', 'Add tabs.', 'Second line.']);
  });

  it('collects artifacts from files and agent replies', () => {
    const runChats = [{ run: PLAN_RUN, items: [{ kind: 'text' as const, text: 'PR: https://github.com/a/b/pull/3' }] }];

    expect(buildTaskViewModel(sources({ runChats })).artifacts.map((artifact) => artifact.url)).toEqual([
      'https://claude.ai/artifact/abc',
      'https://github.com/a/b/pull/3',
    ]);
  });

  it('lists the recorded canvas first and once', () => {
    const view = taskView('T-001', { status: 'awaiting_gate', stage: 'design', artifactUrl: 'https://claude.ai/artifact/abc' });

    expect(buildTaskViewModel(sources({ view, runChats: [] })).artifacts).toEqual([
      { label: 'design canvas', url: 'https://claude.ai/artifact/abc' },
    ]);
  });

  it('lists a recorded canvas outside claude.ai', () => {
    const view = taskView('T-001', { status: 'awaiting_gate', stage: 'design', artifactUrl: 'https://example.dev/canvas' });

    expect(buildTaskViewModel(sources({ view })).artifacts[0]).toEqual({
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

describe('textTabLines', () => {
  const content = {
    chat: [{ text: 'you approved plan', tone: 'you' as const }],
    files: [
      { name: 'brief.md', lines: ['Brief body'] },
      { name: 'plan.md', lines: ['aaa bbb'] },
    ],
    logTitle: 'Log: plan (r1)',
    logLines: ['started'],
  };

  it('picks the lines of each text tab, wrapping files', () => {
    expect(textTabLines({ kind: 'chat' }, content, 80)).toEqual(content.chat);
    expect(textTabLines({ kind: 'brief' }, content, 80)).toEqual([{ text: 'Brief body', tone: 'normal' }]);
    expect(textTabLines({ kind: 'file', name: 'plan.md' }, content, 4)).toEqual([
      { text: 'aaa', tone: 'normal' },
      { text: 'bbb', tone: 'normal' },
    ]);
    expect(textTabLines({ kind: 'overview' }, content, 80)).toEqual([]);
  });

  it('heads the log with its title and shows nothing when there is no output', () => {
    expect(textTabLines({ kind: 'log' }, content, 80)).toEqual([
      { text: 'Log: plan (r1)', tone: 'dim' },
      { text: 'started', tone: 'normal' },
    ]);
    expect(textTabLines({ kind: 'log' }, { ...content, logLines: [] }, 80)).toEqual([]);
  });
});
