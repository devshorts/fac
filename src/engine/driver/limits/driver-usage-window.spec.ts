import { expect, it, onTestFinished, vi } from 'vitest';

import { DriverHarness } from '../../../testing/driver-harness.js';
import { ManualTimerScheduler } from '../../../testing/manual-timer-scheduler.js';
import { SettableClockEnv } from '../../../testing/settable-clock-env.js';

it.each([
  { session: 'available', codes: [1, 0] },
  { session: 'missing', codes: [1, 1, 0] },
])('retries after reset with the rejected session $session', async ({ session, codes }) => {
  const env = new SettableClockEnv(new Date(0));
  const timers = new ManualTimerScheduler();

  const h = DriverHarness.create({
    env,
    timers,
    workflow: { stages: [{ name: 'plan', description: 'Plan', persona: 'planner', gate: 'human' }] },
    personas: [{ name: 'planner', description: 'Plans', prompt: 'Plan.' }],
  });

  onTestFinished(() => h.dispose());
  const task = h.newTask();
  h.runner.enqueue({ turns: [{ text: 'limit' }], exitCode: 1, retryAtMs: 2000 });
  if (session === 'missing') {
    h.runner.enqueue({ turns: [], resumeFailure: 'session-missing' });
  }
  h.runner.enqueue({ turns: [{ text: 'Done.' }] });

  const driving = h.drive(task.id, h.app.driverFor(task.id));

  await vi.waitFor(() => {
    expect(timers.pendingCount).toBe(1);
  });

  expect(h.runner.runs).toHaveLength(1);
  env.setNow(new Date(2000));
  timers.advance(1000);
  const finished = await driving;

  expect(h.runner.runs[1]?.request.resumeSessionId).toBe(h.runner.runs[0]?.sessionId);
  expect(h.runner.runs[1]?.request.firstMessage).toContain('Continue');
  expect(finished.runs[1]?.note).toContain('usage limit reached');
  const fallbackMessage = session === 'missing' ? h.runner.runs[0]?.request.firstMessage : undefined;

  expect(h.runner.runs[2]?.request.firstMessage).toBe(fallbackMessage);
  expect(finished.status).toBe('awaiting_gate');
  expect(finished.cycles).toBe(0);
  expect(finished.runs.map(run => run.exitCode)).toEqual(codes);
});
