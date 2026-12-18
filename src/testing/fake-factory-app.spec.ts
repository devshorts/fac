import { describe, expect, it, vi } from 'vitest';

import { taskNeedsYou } from '../engine/tasks/view/task-links.js';
import { FactoryPaths } from '../paths/factory-paths.js';
import { TaskStatusSchema } from '../tasks/task-state.js';
import { FakeFactoryApp, taskView } from './fake-factory-app.js';

function fakeApp(): FakeFactoryApp {
  return new FakeFactoryApp(new FactoryPaths('/nowhere'), []);
}

describe('taskView', () => {
  it.each(TaskStatusSchema.options)("follows the engine's needsYou rule for %s", status => {
    for (const cancelled of [[], ['T-002']]) {
      const ended = { cancelled, split: [] };
      const view = taskView('T-001', { status, waitsFor: cancelled, ended });

      expect(view.needsYou).toBe(taskNeedsYou({ status, stale: false, waitsForSlot: false, ended }));
    }
  });
});

describe('FakeFactoryApp', () => {
  it('names an unsupplied method when it is called', () => {
    const app = fakeApp();

    expect(() => app.prBody('T-001')).toThrow(/\bprBody\b/);
  });

  it('throws at once from an unsupplied async method', () => {
    const app = fakeApp();

    expect(() => app.drive('T-001')).toThrow(/\bdrive\b/);
  });

  it('lets a spec supply a method', () => {
    const app = fakeApp();
    vi.spyOn(app, 'prBody').mockReturnValue('body');

    expect(app.prBody('T-001')).toBe('body');
  });

  it('can be the value of a promise', async () => {
    const app = fakeApp();

    expect(await Promise.resolve(app)).toBe(app);
  });
});
