import { afterEach, describe, expect, it, vi } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';
import type { TaskStatus } from '../tasks/task-state.js';

import { agentRun, type FakeFactoryApp, taskView } from '../testing/fake-factory-app.js';
import { KEYS, TuiHarness, type TuiHarnessOptions } from '../testing/tui-harness.js';
import { panelTop } from './screen-layout.js';

const harnesses: TuiHarness[] = [];
const PLAN_RUN = agentRun('r1', { stage: 'plan', persona: 'planner', startedAt: '2026-01-01T10:00:00.000Z' });
const CHANGED_TITLE = 'Changed by the engine';

afterEach(() => {
  harnesses.splice(0).forEach(h => {
    h.dispose();
  });
});

/** Starts the TUI on `views` and forgets the listing its first frame made. */
async function started(
  views: TaskView[],
  options: Pick<TuiHarnessOptions, 'appProps' | 'size'> = {}
): Promise<TuiHarness> {
  const h = TuiHarness.create(views, options);
  harnesses.push(h);

  h.writeTaskFile(
    'T-001',
    'brief.md',
    Array.from({ length: 80 }, (_, index) => `brief line ${index + 1}`).join('\n\n')
  );

  await h.start();
  h.app.listTasks.mockClear();

  return h;
}

function runningViews(): TaskView[] {
  return [taskView('T-001', { status: 'running', runs: [PLAN_RUN] }), taskView('T-002', { status: 'running' })];
}

/** The view of T-001 after the engine applied a change. */
function changedView(status: TaskStatus): TaskView {
  const view = taskView('T-001', { status });

  return { ...view, task: { ...view.task, title: CHANGED_TITLE } };
}

async function pressKeysThatChangeTheFrame(h: TuiHarness, ...keys: string[]): Promise<void> {
  for (const key of keys) {
    const before = h.rawFrame();
    await h.press(key);
    expect(h.rawFrame(), `${JSON.stringify(key)} did nothing`).not.toBe(before);
  }
}

describe('keys that only change the screen do not list the tasks', () => {
  it('up and down in the task list', async () => {
    const h = await started(runningViews());

    await pressKeysThatChangeTheFrame(h, KEYS.down, KEYS.up);

    expect(h.app.listTasks).not.toHaveBeenCalled();
  });

  it('opening and leaving the task view', async () => {
    const h = await started(runningViews());

    await pressKeysThatChangeTheFrame(h, KEYS.enter, KEYS.esc);

    expect(h.app.listTasks).not.toHaveBeenCalled();
  });

  it('switching tabs, moving focus and scrolling inside a tab', async () => {
    const h = await started(runningViews());

    await pressKeysThatChangeTheFrame(h, KEYS.enter, KEYS.right, KEYS.right);
    expect(h.app.listTasks).not.toHaveBeenCalled();
    expect(h.activeTab()).toBe('Brief');
    await pressKeysThatChangeTheFrame(h, KEYS.down, KEYS.down, KEYS.down, KEYS.up);

    expect(h.app.listTasks).not.toHaveBeenCalled();
  });

  it('scrolling the help overlay', async () => {
    const h = await started(runningViews());

    await pressKeysThatChangeTheFrame(h, '?', KEYS.down, KEYS.up, KEYS.esc);

    expect(h.app.listTasks).not.toHaveBeenCalled();
  });

  it('scrolling the graph overlay', async () => {
    const h = await started(runningViews(), { size: { rows: 8 } });

    await pressKeysThatChangeTheFrame(h, 'g', KEYS.down, KEYS.up, KEYS.right, KEYS.esc);

    expect(h.app.listTasks).not.toHaveBeenCalled();
  });
});

describe('the mouse does not list the tasks', () => {
  it('when the wheel scrolls the list or a tab', async () => {
    const h = await started(runningViews());

    await h.wheel('down', { x: 4, y: 3 });
    expect(h.selectedTaskId()).toBe('T-002');
    await h.wheel('up', { x: 4, y: 3 });
    await h.press(KEYS.enter, KEYS.right, KEYS.right);
    const top = h.frame();
    await h.wheel('down', { x: 4, y: panelTop(2) + 2 });

    expect(h.frame()).not.toBe(top);
    expect(h.app.listTasks).not.toHaveBeenCalled();
  });

  it('when a click selects a task', async () => {
    const h = await started(runningViews());

    const y = h
      .frame()
      .split('\n')
      .findIndex(row => row.includes('Task T-002'));

    await h.click({ x: 8, y });

    expect(h.selectedTaskId()).toBe('T-002');
    expect(h.app.listTasks).not.toHaveBeenCalled();
  });
});

interface ChangeCase {
  readonly name: string;
  readonly status: TaskStatus;
  readonly keys: readonly string[];
  /** Makes the app call behind the keys apply `effect`. */
  readonly onCall: (app: FakeFactoryApp, effect: () => void) => void;
}

const CHANGES: readonly ChangeCase[] = [
  {
    name: 'approve',
    status: 'awaiting_gate',
    keys: ['a', 'y'],
    onCall: (app, effect) => app.approve.mockImplementation(effect),
  },
  { name: 'pause', status: 'running', keys: ['p'], onCall: (app, effect) => app.pause.mockImplementation(effect) },
  { name: 'start', status: 'ready', keys: ['p'], onCall: (app, effect) => app.resume.mockImplementation(effect) },
  { name: 'stop', status: 'running', keys: ['s'], onCall: (app, effect) => app.stop.mockImplementation(effect) },
  {
    name: 'cancel',
    status: 'paused',
    keys: ['x', 'x'],
    onCall: (app, effect) =>
      app.cancel.mockImplementation(
        taskId =>
          new Promise(resolve => {
            effect();
            resolve({ taskId, steps: [], failed: false });
          })
      ),
  },
  {
    name: 'resume from a stage',
    status: 'paused',
    keys: ['b', KEYS.enter],
    onCall: (app, effect) => app.resume.mockImplementation(effect),
  },
  {
    name: 'remove the worktree',
    status: 'paused',
    keys: ['W'],
    onCall: (app, effect) => app.clean.mockImplementation(effect),
  },
];

describe('a rename from outside the TUI', () => {
  it.each([
    { name: 'list', keys: [] },
    { name: 'task view', keys: [KEYS.enter] },
  ])('an open $name shows the new title without a key press', async ({ keys }) => {
    const h = await started(runningViews(), { appProps: { pollMs: 20 } });
    await h.press(...keys);
    expect(h.frame()).not.toContain(CHANGED_TITLE);

    h.app.replaceView(changedView('running'));

    await vi.waitFor(() => {
      expect(h.frame()).toContain(CHANGED_TITLE);
    });
  });
});

describe('keys that change a task', () => {
  it.each(CHANGES)('$name shows the new state at once', async ({ status, keys, onCall }) => {
    const h = await started([taskView('T-001', { status })]);

    onCall(h.app, () => {
      h.app.replaceView(changedView('paused'));
    });

    await h.press(...keys);

    expect(h.frame()).toContain(CHANGED_TITLE);
  });

  it.each(CHANGES)('$name that fails shows the error and still lists the tasks', async ({ status, keys, onCall }) => {
    const h = await started([taskView('T-001', { status })]);

    onCall(h.app, () => {
      h.app.replaceView(changedView(status));
      throw new Error('driver refused');
    });

    await h.press(...keys);

    expect(h.statusRow()).toContain('driver refused');
    expect(h.frame()).toContain(CHANGED_TITLE);
  });
});

describe('keys that open a program', () => {
  it.each([
    { name: 'the reply editor', key: 'R' },
    { name: 'a task file', key: 'f' },
    { name: 'the agent session', key: 'o' },
  ])('$name shows what the program changed once it closes', async ({ key }) => {
    const run = vi.fn(() => {
      h.app.replaceView(changedView('paused'));

      return Promise.resolve(0);
    });

    const h = await started([taskView('T-001', { status: 'paused' })], { appProps: { handoff: { run } } });
    h.app.resumeTarget.mockReturnValue({ argv: ['agent'], cwd: '.', sessionName: 'fac T-001 plan (planner)' });

    await h.press(key);

    expect(run).toHaveBeenCalledTimes(1);
    expect(h.frame()).toContain(CHANGED_TITLE);
  });
});

interface SendCase {
  readonly name: string;
  readonly status: TaskStatus;
  readonly open: readonly string[];
  readonly call: 'reply' | 'say';
  /** Keys that lead from the sent line back to the dashboard. */
  readonly back: readonly string[];
}

const SENDS: readonly SendCase[] = [
  { name: 'a reply typed after r', status: 'awaiting_gate', open: ['r'], call: 'reply', back: [] },
  { name: 'a message typed after t', status: 'running', open: ['t'], call: 'say', back: [] },
  { name: 'a message from the dashboard prompt', status: 'running', open: ['m'], call: 'say', back: [] },
  {
    name: 'a message from the Chat tab',
    status: 'running',
    open: [KEYS.enter, 't'],
    call: 'say',
    back: [KEYS.esc, KEYS.esc],
  },
];

describe('sending text', () => {
  it.each(SENDS)('$name shows the new state at once', async ({ status, open, call, back }) => {
    const h = await started([taskView('T-001', { status })]);

    h.app[call].mockImplementation(() => {
      h.app.replaceView(changedView(status));

      return 'stage';
    });

    await h.press(...open);
    await h.type('use the cache');
    await h.press(KEYS.enter, ...back);

    expect(h.frame()).toContain(CHANGED_TITLE);
  });

  it.each(SENDS)('$name that fails shows the error and still lists the tasks', async ({ status, open, call }) => {
    const h = await started([taskView('T-001', { status })]);

    h.app[call].mockImplementation(() => {
      throw new Error('driver refused');
    });

    await h.press(...open);
    await h.type('use the cache');
    h.app.listTasks.mockClear();
    await h.press(KEYS.enter);

    expect(h.statusRow()).toContain('driver refused');
    expect(h.app.listTasks).toHaveBeenCalledTimes(1);
  });
});
