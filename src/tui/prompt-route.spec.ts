import { describe, expect, it, vi } from 'vitest';

import type { FactoryAppApi } from '../engine/engine-contracts.js';
import type { GateSource } from '../tasks/task-state.js';

import { FactoryError } from '../engine/errors.js';
import { agentRun, taskView, type TaskViewOptions } from '../testing/fake-factory-app.js';
import { promptLabels, promptRoute, ResumeAfterSayError, sendPrompt, sentText } from './prompt-route.js';

class RecordingApp {
  readonly reply = vi.fn<(taskId: string, text: string, source: GateSource) => void>();
  readonly resume = vi.fn<(taskId: string) => void>();
  readonly say = vi.fn<FactoryAppApi['say']>(() => 'stage');
}

describe('promptRoute', () => {
  const runs = [agentRun('r1', { stage: 'plan', persona: 'planner', startedAt: '2026-01-01T10:00:00.000Z' })];

  it.each<{ name: string; task: TaskViewOptions; route: ReturnType<typeof promptRoute> }>([
    { name: 'blocked', task: { status: 'blocked', runs }, route: 'say-then-resume' },
    { name: 'failed', task: { status: 'failed', runs }, route: 'say-then-resume' },
    { name: 'gated', task: { status: 'awaiting_gate', runs }, route: 'reply' },
    { name: 'running', task: { status: 'running', runs }, route: 'say' },
    { name: 'queued', task: { status: 'ready' }, route: 'brief' },
    { name: 'held', task: { status: 'ready', hold: { source: 'cli' } }, route: 'brief' },
    { name: 'queued onboard', task: { status: 'ready', kind: 'onboard' }, route: undefined },
    { name: 'ready task between stages', task: { status: 'ready', runs }, route: undefined },
    { name: 'paused', task: { status: 'paused' }, route: undefined },
    { name: 'done', task: { status: 'done', runs }, route: undefined },
    { name: 'cancelled', task: { status: 'cancelled' }, route: undefined },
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
  ] as const)('names a %s route "%s" on the key that opens the prompt and the key that sends', (route, label) => {
    expect(promptLabels(route)).toEqual({ 'focus-prompt': label, 'send-prompt': label });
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
  it('says the text, then resumes a blocked or failed task', () => {
    const app = new RecordingApp();

    const status = sendPrompt(app, { taskId: 'T-001', route: 'say-then-resume', text: 'Use the old API.' });

    expect(app.say).toHaveBeenCalledWith('T-001', 'Use the old API.');
    expect(app.resume).toHaveBeenCalledWith('T-001');
    expect(app.say.mock.invocationCallOrder[0]).toBeLessThan(app.resume.mock.invocationCallOrder[0] ?? 0);
    expect(app.reply).not.toHaveBeenCalled();
    expect(status).toBe('Sent to T-001 and resumed it.');
  });

  it('tells a queued message apart from an unsent one when the resume fails', () => {
    const app = new RecordingApp();

    app.resume.mockImplementation(() => {
      throw new FactoryError('T-001 is done');
    });

    const send = () => sendPrompt(app, { taskId: 'T-001', route: 'say-then-resume', text: 'Use the old API.' });

    expect(send).toThrow(ResumeAfterSayError);
    expect(send).toThrow('Sent to T-001, but it did not resume: T-001 is done');
  });

  it('replies at a gate as the TUI', () => {
    const app = new RecordingApp();

    expect(sendPrompt(app, { taskId: 'T-001', route: 'reply', text: 'Pick Redis.' })).toBe('Replied to T-001.');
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
});
