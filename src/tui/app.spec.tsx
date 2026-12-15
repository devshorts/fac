import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { render } from 'ink-testing-library';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WorkflowSchema, type FactoryConfig } from '../config/schema.js';
import type { FactoryAppApi, TaskView } from '../engine/engine-contracts.js';
import { FactoryPaths } from '../paths/factory-paths.js';
import type { TaskStatus } from '../tasks/task-state.js';
import { App } from './app.js';
import { KEY_BINDINGS } from './key-bindings.js';

const NEEDS_YOU: ReadonlySet<TaskStatus> = new Set(['awaiting_gate', 'blocked', 'failed']);

function taskView(id: string, status: TaskStatus): TaskView {
  return {
    task: {
      id,
      title: `Task ${id}`,
      branch: `factory/${id}`,
      worktree: `.factory/worktrees/${id}`,
      baseRef: 'abc123',
      stage: 'plan',
      status,
      setupDone: true,
      loops: {},
      inboxCursor: 0,
      runs: [],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    driverAlive: status === 'running',
    stale: false,
    needsYou: NEEDS_YOU.has(status),
    gate: 'if-needed',
  };
}

class FakeFactoryApp implements FactoryAppApi {
  readonly config: FactoryConfig = {
    workflow: WorkflowSchema.parse({ stages: [{ name: 'plan', description: 'Plan it', persona: 'planner' }] }),
    personas: new Map(),
    contextDocs: [],
    localNotes: new Map(),
  };
  readonly approve = vi.fn<(taskId: string) => void>();
  readonly reply = vi.fn<(taskId: string, text: string) => void>();
  readonly say = vi.fn<(taskId: string, text: string) => void>();
  readonly pause = vi.fn<(taskId: string) => void>();
  readonly stop = vi.fn<(taskId: string) => void>();
  readonly resume = vi.fn<(taskId: string) => void>();
  readonly clean = vi.fn<(taskId: string, options: { force: boolean }) => void>();
  readonly ensureDriver = vi.fn<(taskId: string) => void>();

  constructor(
    readonly paths: FactoryPaths,
    private readonly views: TaskView[],
  ) {}

  listTasks(): TaskView[] {
    return this.views;
  }

  getTask(taskId: string): TaskView {
    const view = this.views.find((candidate) => candidate.task.id === taskId);
    if (view === undefined) {
      throw new Error(`no ${taskId}`);
    }
    return view;
  }

  newTask(): never {
    throw new Error('not used');
  }

  gateQuestions(): never {
    throw new Error('not used');
  }

  answer(): never {
    throw new Error('not used');
  }

  resumeTarget(): undefined {
    return undefined;
  }

  formatLogLine(_run: unknown, raw: string): string {
    return raw;
  }

  drive(): never {
    throw new Error('not used');
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

describe('TUI App', () => {
  let repoRoot: string;

  beforeEach(() => {
    repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-tui-'));
  });

  afterEach(() => {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  });

  function renderApp(views: TaskView[]) {
    const app = new FakeFactoryApp(new FactoryPaths(repoRoot), views);
    const instance = render(<App app={app} editor="true" pollMs={60_000} />);
    return { app, instance };
  }

  it('lists tasks that need you first, then running, then the rest, hiding done', async () => {
    const { instance } = renderApp([
      taskView('T-001', 'running'),
      taskView('T-002', 'done'),
      taskView('T-003', 'awaiting_gate'),
      taskView('T-004', 'paused'),
    ]);

    await settle();
    const frame = instance.lastFrame() ?? '';

    expect(frame.indexOf('T-003')).toBeGreaterThanOrEqual(0);
    expect(frame.indexOf('T-003')).toBeLessThan(frame.indexOf('T-001'));
    expect(frame.indexOf('T-001')).toBeLessThan(frame.indexOf('T-004'));
    expect(frame).not.toContain('T-002');
    instance.unmount();
  });

  it('approves the selected task on enter', async () => {
    const { app, instance } = renderApp([taskView('T-001', 'running'), taskView('T-002', 'awaiting_gate')]);
    await settle();

    instance.stdin.write('\r');
    await settle();

    expect(app.approve).toHaveBeenCalledWith('T-002');
    expect(instance.lastFrame()).toContain('Approved T-002.');
    instance.unmount();
  });

  it('sends a one-line reply typed after r', async () => {
    const { app, instance } = renderApp([taskView('T-001', 'awaiting_gate')]);
    await settle();

    instance.stdin.write('r');
    await settle();
    instance.stdin.write('use the cache');
    await settle();
    instance.stdin.write('\r');
    await settle();

    expect(app.reply).toHaveBeenCalledWith('T-001', 'use the cache');
    instance.unmount();
  });

  it('shows every key binding in the ? overlay', async () => {
    const { instance } = renderApp([taskView('T-001', 'running')]);
    await settle();

    instance.stdin.write('?');
    await settle();
    const frame = instance.lastFrame() ?? '';

    for (const binding of KEY_BINDINGS) {
      expect(frame).toContain(binding.key);
      expect(frame).toContain(binding.description);
    }
    instance.unmount();
  });
});
