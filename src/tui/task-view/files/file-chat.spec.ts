import { describe, expect, it, vi } from 'vitest';

import type { FactoryAppApi } from '../../../engine/engine-contracts.js';
import type { TaskStatus } from '../../../tasks/task-state.js';

import { FactoryError } from '../../../engine/errors.js';
import { changedFile, changedHunk } from '../../../testing/changed-file-fixtures.js';
import { agentRun, taskView } from '../../../testing/fake-factory-app.js';
import {
  fileChatPlaceholder,
  fileChatRoute,
  type FileChatRoute,
  fileChatTitle,
  sendFailureStatus,
  sendFileChat,
} from './file-chat.js';

const HUNK = changedHunk({ start: 40, lines: [' a', '+b', ' c'] });
const FILE = changedFile('src/tui/graph-overlay.tsx', { hunks: [HUNK] });
const CONTEXT = 'src/tui/graph-overlay.tsx (committed) lines 40-42';

function fakeApp(options: { started?: boolean } = {}) {
  return {
    say: vi.fn<FactoryAppApi['say']>(() => 'stage'),
    reply: vi.fn<FactoryAppApi['reply']>(() => 'started'),
    resume: vi.fn<FactoryAppApi['resume']>(() => 'started'),
    newTask: vi.fn(() => ({ task: taskView('T-041', { status: 'ready' }).task, started: options.started ?? false })),
  };
}

const RUN = agentRun('r1', { stage: 'review', persona: 'reviewer', startedAt: '2026-01-01T10:00:00.000Z' });

/** A task that has run, unless `runs` says otherwise. */
function taskIn(status: TaskStatus, runs = [RUN]) {
  return taskView('T-012', { status, stage: 'review', runs }).task;
}

const QUEUED = taskIn('ready', []);
const HELD = taskIn('brainstorming', [{ ...RUN, sessionId: 'sess-1' }]);

function request(status: TaskStatus, text = 'why?') {
  return { task: taskIn(status), file: FILE, hunk: HUNK, text };
}

function words(spans: readonly { text: string }[]): string {
  return spans.map(piece => piece.text).join('');
}

const ROUTES: Record<TaskStatus, FileChatRoute> = {
  ready: 'say',
  running: 'say',
  paused: 'say',
  awaiting_gate: 'reply',
  awaiting_tasks: 'say',
  brainstorming: 'say',
  blocked: 'say-then-resume',
  failed: 'say-then-resume',
  done: 'new-task',
  cancelled: 'new-task',
  split: 'new-task',
};

describe('fileChatRoute', () => {
  it.each(Object.entries(ROUTES) as [TaskStatus, FileChatRoute][])('%s -> %s', (status, route) => {
    expect(fileChatRoute(taskIn(status))).toBe(route);
  });

  it('talks with the agent of a held task that has a session', () => {
    expect(fileChatRoute(HELD)).toBe('brainstorm');
  });

  it('sends a message about a queued task to the brief agent', () => {
    expect(fileChatRoute(QUEUED)).toBe('brief');
  });
});

describe('sendFileChat', () => {
  it.each(['ready', 'running', 'paused'] as const)('says the message with its file and lines to a %s task', status => {
    const app = fakeApp();

    const result = sendFileChat(app, request(status));

    expect(app.say).toHaveBeenCalledExactlyOnceWith('T-012', `${CONTEXT}: why?`);
    expect(app.resume).not.toHaveBeenCalled();
    expect(words(result)).toBe('Sent. The answer appears in Chat.  "why?"');
    expect(result.map(piece => piece.tone)).toEqual(['green', 'text', 'dim']);
  });

  it('says that a message to a queued task updates the brief', () => {
    const app = fakeApp();

    const result = sendFileChat(app, { ...request('ready'), task: QUEUED });

    expect(app.say).toHaveBeenCalledExactlyOnceWith('T-012', `${CONTEXT}: why?`);
    expect(words(result)).toBe('Sent to update the brief. The answer appears in Chat.  "why?"');
  });

  it('says the message to the agent of a held task', () => {
    const app = fakeApp();

    const result = sendFileChat(app, { ...request('brainstorming'), task: HELD });

    expect(app.say).toHaveBeenCalledExactlyOnceWith('T-012', `${CONTEXT}: why?`);
    expect(app.reply).not.toHaveBeenCalled();
    expect(words(result)).toBe('Sent. The answer appears in Chat.  "why?"');

    expect(fileChatTitle({ ...request('brainstorming'), task: HELD, persona: 'reviewer', width: 120 })).toBe(
      `To reviewer: ${CONTEXT}`
    );
  });

  it('replies at a gate', () => {
    const app = fakeApp();

    const result = sendFileChat(app, request('awaiting_gate'));

    expect(app.reply).toHaveBeenCalledExactlyOnceWith('T-012', `${CONTEXT}: why?`, 'tui');
    expect(words(result)).toBe('Replied to the review gate. The answer appears in Chat.  "why?"');
  });

  it.each(['blocked', 'failed'] as const)('resumes a %s task once, with the message', status => {
    const app = fakeApp();

    const result = sendFileChat(app, request(status));

    expect(app.resume).toHaveBeenCalledExactlyOnceWith('T-012', { text: `${CONTEXT}: why?` });
    expect(app.say).not.toHaveBeenCalled();
    expect(words(result)).toBe('Sent and resumed T-012. The answer appears in Chat.  "why?"');
  });

  it('creates a follow-up task for a done task and says whether it started', () => {
    const queued = fakeApp();
    const started = fakeApp({ started: true });

    const queuedResult = sendFileChat(queued, request('done'));
    const startedResult = sendFileChat(started, request('done'));

    expect(queued.newTask).toHaveBeenCalledExactlyOnceWith({
      title: 'Follow up on src/tui/graph-overlay.tsx (T-012)',
      brief: `${CONTEXT}:\n\nwhy?`,
      after: [],
    });

    expect(words(queuedResult)).toBe(
      'Created T-041; queued until a slot is free.  Follow up on src/tui/graph-overlay.tsx (T-012)'
    );

    expect(words(startedResult)).toBe('Created T-041; started.  Follow up on src/tui/graph-overlay.tsx (T-012)');
  });
});

describe('sendFailureStatus', () => {
  it('joins the lines of an error and keeps the spaces within a line', () => {
    const { spans, error } = sendFailureStatus(new FactoryError('git failed:\n  no  such ref'));

    expect(words(spans)).toBe('Not sent: git failed: no  such ref');
    expect(error).toBe(true);
  });
});

describe('fileChatTitle', () => {
  it.each([
    { status: 'running' as const, persona: 'builder', expected: `To builder: ${CONTEXT}` },
    { status: 'running' as const, persona: undefined, expected: `To the agent: ${CONTEXT}` },
    { status: 'awaiting_gate' as const, persona: 'reviewer', expected: `Reply to the review gate: ${CONTEXT}` },
    { status: 'blocked' as const, persona: 'builder', expected: `To builder, then resume: ${CONTEXT}` },
    { status: 'failed' as const, persona: undefined, expected: `To the agent, then resume: ${CONTEXT}` },
    { status: 'done' as const, persona: undefined, expected: `New follow-up task: ${CONTEXT}` },
  ])('$status with persona $persona', ({ status, persona, expected }) => {
    expect(fileChatTitle({ ...request(status), persona, width: 120 })).toBe(expected);
  });

  it('names the brief for a queued task', () => {
    expect(fileChatTitle({ ...request('ready'), task: QUEUED, persona: 'reviewer', width: 120 })).toBe(
      `Update the brief: ${CONTEXT}`
    );
  });

  it('cuts the start of the path, so the state and the lines stay', () => {
    expect(fileChatTitle({ ...request('running'), persona: 'builder', width: 50 })).toBe(
      'To builder: ..-overlay.tsx (committed) lines 40-42'
    );
  });
});

describe('fileChatPlaceholder', () => {
  it.each([
    { route: 'say', expected: 'type a question about these lines' },
    { route: 'brainstorm', expected: 'type a question about these lines' },
    { route: 'brief', expected: 'update the brief; does not start the task' },
    { route: 'reply', expected: 'type a reply; the stage runs again with it' },
    { route: 'say-then-resume', expected: 'type a message; the task resumes with it' },
    { route: 'new-task', expected: 'describe the follow-up task' },
  ] as const)('$route', ({ route, expected }) => {
    expect(fileChatPlaceholder(route, HUNK)).toBe(expected);
  });

  it('asks about the file when it has no hunks', () => {
    expect(fileChatPlaceholder('say', undefined)).toBe('type a question about this file');
  });
});
