import { describe, expect, it, vi } from 'vitest';

import type { FactoryAppApi } from '../engine/engine-contracts.js';

import { FactoryError } from '../engine/errors.js';
import { agentRun, taskView, type TaskViewOptions } from '../testing/fake-factory-app.js';
import {
  promptLabels,
  promptRoute,
  replyToGate,
  reportSent,
  sayToAgent,
  sendPrompt,
  sentText,
} from './prompt-route.js';

class RecordingApp {
  readonly reply = vi.fn<FactoryAppApi['reply']>(() => 'started');
  readonly resume = vi.fn<FactoryAppApi['resume']>(() => 'started');
  readonly say = vi.fn<FactoryAppApi['say']>(() => 'stage');
}

describe('promptRoute', () => {
  const runs = [agentRun('r1', { stage: 'plan', persona: 'planner', startedAt: '2026-01-01T10:00:00.000Z' })];
  const sessions = runs.map(run => ({ ...run, sessionId: 'sess-1' }));
  const brainstorm = { held: { next: 'gate', talked: false } } as const;

  it.each<{ name: string; task: TaskViewOptions; route: ReturnType<typeof promptRoute> }>([
    { name: 'blocked', task: { status: 'blocked', runs }, route: 'say-then-resume' },
    { name: 'failed', task: { status: 'failed', runs }, route: 'say-then-resume' },
    { name: 'gated', task: { status: 'awaiting_gate', runs }, route: 'reply' },
    { name: 'running', task: { status: 'running', runs }, route: 'say' },
    { name: 'queued', task: { status: 'ready' }, route: 'brief' },
    { name: 'held', task: { status: 'ready', hold: { source: 'cli' } }, route: 'brief' },
    { name: 'queued onboard', task: { status: 'ready', kind: 'onboard' }, route: undefined },
    { name: 'ready task between stages', task: { status: 'ready', runs }, route: undefined },
    { name: 'paused', task: { status: 'paused' }, route: 'say-then-resume' },
    { name: 'done', task: { status: 'done', runs }, route: undefined },
    { name: 'cancelled', task: { status: 'cancelled' }, route: undefined },
    { name: 'brainstorming', task: { status: 'brainstorming', runs: sessions, brainstorm }, route: 'brainstorm' },
    { name: 'brainstorming without a session', task: { status: 'brainstorming', runs, brainstorm }, route: undefined },
  ])('routes a $name task to $route', ({ task, route }) => {
    expect(promptRoute(taskView('T-001', task).task)).toBe(route);
  });
});

describe('promptLabels', () => {
  it.each([
    ['reply', 'reply'],
    ['say', 'send'],
    ['brief', 'update brief'],
    ['say-then-resume', 'send and resume'],
    ['brainstorm', 'send'],
  ] as const)('names a %s route "%s" on the key that sends', (route, label) => {
    expect(promptLabels(route)).toEqual({ 'send-prompt': label });
  });

  it('keeps the table labels without a route', () => {
    expect(promptLabels(undefined)).toEqual({});
  });
});

describe('sentText', () => {
  it('says who hears the message', () => {
    expect(sentText('T-001', 'brief')).toBe('Sent to T-001; an agent updates its brief.');
    expect(sentText('T-001', 'stage')).toBe('Sent to T-001.');
  });
});

describe('sendPrompt', () => {
  it('resumes a stopped task once, with the text', () => {
    const app = new RecordingApp();

    const status = sendPrompt(app, { taskId: 'T-001', route: 'say-then-resume', text: 'Use the old API.' });

    expect(app.resume).toHaveBeenCalledExactlyOnceWith('T-001', { text: 'Use the old API.' });
    expect(app.say).not.toHaveBeenCalled();
    expect(app.reply).not.toHaveBeenCalled();
    expect(status).toBe('Sent to T-001 and resumed it. A driver started for it.');
  });

  it('replies at a gate as the TUI', () => {
    const app = new RecordingApp();

    expect(sendPrompt(app, { taskId: 'T-001', route: 'reply', text: 'Pick Redis.' })).toBe(
      'Replied to T-001. A driver started for it.'
    );

    expect(app.reply).toHaveBeenCalledWith('T-001', 'Pick Redis.', 'tui');
    expect(app.say).not.toHaveBeenCalled();
    expect(app.resume).not.toHaveBeenCalled();
  });

  it('reports where the engine sent a message for the brief, because the task may have started since', () => {
    const app = new RecordingApp();
    app.say.mockReturnValueOnce('brief');
    const request = { taskId: 'T-001', route: 'brief', text: 'Support SSO.' } as const;

    expect(sendPrompt(app, request)).toBe('Sent to T-001; an agent updates its brief.');
    expect(sendPrompt(app, request)).toBe('Sent to T-001.');
    expect(app.say).toHaveBeenCalledWith('T-001', 'Support SSO.');
    expect(app.resume).not.toHaveBeenCalled();
  });

  it('says to a running task without resuming it', () => {
    const app = new RecordingApp();

    expect(sendPrompt(app, { taskId: 'T-001', route: 'say', text: 'Smaller, please.' })).toBe('Sent to T-001.');
    expect(app.say).toHaveBeenCalledWith('T-001', 'Smaller, please.');
    expect(app.resume).not.toHaveBeenCalled();
  });

  it('says to a held task without resuming it or answering a gate', () => {
    const app = new RecordingApp();

    expect(sendPrompt(app, { taskId: 'T-001', route: 'brainstorm', text: 'Why two tables?' })).toBe('Sent to T-001.');
    expect(app.say).toHaveBeenCalledExactlyOnceWith('T-001', 'Why two tables?');
    expect(app.resume).not.toHaveBeenCalled();
    expect(app.reply).not.toHaveBeenCalled();
  });
});

describe('replyToGate', () => {
  it('replies as the TUI and says so', () => {
    const app = new RecordingApp();

    expect(replyToGate(app, { taskId: 'T-001', text: 'Keep it small.' })).toBe(
      'Replied to T-001. A driver started for it.'
    );

    expect(app.reply).toHaveBeenCalledExactlyOnceWith('T-001', 'Keep it small.', 'tui');
  });
});

describe('sayToAgent', () => {
  it.each([
    { target: 'stage', status: 'awaiting_gate', expected: 'Sent to T-001. The gate stays open.' },
    { target: 'stage', status: 'running', expected: 'Sent to T-001.' },
    { target: 'brief', status: 'ready', expected: 'Sent to T-001; an agent updates its brief.' },
  ] as const)('says to a $status task and reports "$expected"', ({ target, status, expected }) => {
    const say = vi.fn<FactoryAppApi['say']>(() => target);
    const app = { getTask: () => taskView('T-001', { status }), say };

    expect(sayToAgent(app, { taskId: 'T-001', text: 'Why Redis?' })).toBe(expected);
    expect(say).toHaveBeenCalledExactlyOnceWith('T-001', 'Why Redis?');
  });
});

describe('reportSent', () => {
  function recordingStatus() {
    return { notify: vi.fn<(text: string) => void>(), notifyError: vi.fn<(text: string) => void>() };
  }

  it('reports what was sent and returns true', () => {
    const status = recordingStatus();

    expect(reportSent(status, () => 'Sent to T-001.')).toBe(true);
    expect(status.notify).toHaveBeenCalledExactlyOnceWith('Sent to T-001.');
    expect(status.notifyError).not.toHaveBeenCalled();
  });

  it('reports the error and returns false when the send fails', () => {
    const status = recordingStatus();

    const failing = () => {
      throw new FactoryError('Nothing would hear this');
    };

    expect(reportSent(status, failing)).toBe(false);
    expect(status.notifyError).toHaveBeenCalledExactlyOnceWith('Nothing would hear this');
    expect(status.notify).not.toHaveBeenCalled();
  });
});
