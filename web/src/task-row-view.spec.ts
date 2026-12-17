import { describe, expect, it } from 'vitest';

import { commandRun, taskView } from '../../src/testing/fake-factory-app.js';
import { inStageText, pillLabel, statusTone } from './task-row-view.js';

describe('task row pill', () => {
  it('shows a cancelled task as a muted "cancelled" pill', () => {
    const view = taskView('T-001', { status: 'cancelled' });

    expect(pillLabel(view)).toBe('cancelled');
    expect(statusTone(view)).toBe('muted');
  });
});

describe('the pill of a task that waits for other tasks', () => {
  it('is muted and says so', () => {
    const view = taskView('T-001', { status: 'awaiting_tasks', waitsFor: ['T-002'] });

    expect(pillLabel(view)).toBe('waiting on tasks');
    expect(statusTone(view)).toBe('muted');
  });
});

describe('the pill of a task in brainstorm mode', () => {
  it('is yellow while the task is held', () => {
    const view = taskView('T-001', { status: 'brainstorming', brainstorm: { held: { next: 'gate', talked: false } } });

    expect(pillLabel(view)).toBe('brainstorming');
    expect(statusTone(view)).toBe('yellow');
  });

  it('keeps its status and color until then', () => {
    const view = taskView('T-001', { status: 'running', brainstorm: {} });

    expect(pillLabel(view)).toBe('running (brainstorm)');
    expect(statusTone(view)).toBe('cyan');
  });
});

describe('in stage text', () => {
  it('stops the clock for a cancelled task', () => {
    const view = taskView('T-001', {
      status: 'cancelled',
      stage: 'build',
      runs: [
        {
          ...commandRun('r1', { stage: 'build', startedAt: '2026-01-01T00:00:00.000Z' }),
          endedAt: '2026-01-01T00:02:00.000Z',
        },
      ],
    });

    expect(inStageText(view, ['plan', 'build'], new Date('2026-01-02T00:00:00.000Z'))).toBe('2m');
  });
});
