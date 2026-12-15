import { describe, expect, it, vi } from 'vitest';

import type { GateSource, TaskStatus } from '../../tasks/task-state.js';
import { promptRoute, sendPrompt } from './prompt-route.js';

class RecordingApp {
  readonly say = vi.fn<(taskId: string, text: string) => void>();
  readonly reply = vi.fn<(taskId: string, text: string, source: GateSource) => void>();
  readonly resume = vi.fn<(taskId: string) => void>();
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
