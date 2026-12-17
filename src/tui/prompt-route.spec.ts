import { describe, expect, it, vi } from 'vitest';

import type { FactoryAppApi } from '../engine/engine-contracts.js';
import type { GateSource, TaskStatus } from '../tasks/task-state.js';

import { FactoryError } from '../engine/errors.js';
import { promptLabels, promptRoute, ResumeAfterSayError, sendPrompt } from './prompt-route.js';

class RecordingApp {
  readonly reply = vi.fn<(taskId: string, text: string, source: GateSource) => void>();
  readonly resume = vi.fn<(taskId: string) => void>();
  readonly say = vi.fn<FactoryAppApi['say']>(() => 'stage');
}

describe('promptRoute', () => {
  it.each([
    ['blocked', 'say-then-resume'],
    ['failed', 'say-then-resume'],
    ['awaiting_gate', 'reply'],
    ['running', 'say'],
    ['ready', undefined],
    ['paused', undefined],
    ['done', undefined],
    ['cancelled', undefined],
  ] as const)('routes a %s task to %s', (status: TaskStatus, route) => {
    expect(promptRoute(status)).toBe(route);
  });
});

describe('promptLabels', () => {
  it.each([
    ['reply', 'reply'],
    ['say', 'send'],
    ['say-then-resume', 'send and resume'],
  ] as const)('names a %s route "%s" on the key that opens the prompt and the key that sends', (route, label) => {
    expect(promptLabels(route)).toEqual({ 'focus-prompt': label, 'send-prompt': label });
  });

  it('keeps the table labels without a route', () => {
    expect(promptLabels(undefined)).toEqual({});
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

  it('says to a running task without resuming it', () => {
    const app = new RecordingApp();

    expect(sendPrompt(app, { taskId: 'T-001', route: 'say', text: 'Smaller, please.' })).toBe('Sent to T-001.');
    expect(app.say).toHaveBeenCalledWith('T-001', 'Smaller, please.');
    expect(app.resume).not.toHaveBeenCalled();
  });
});
