import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { render } from 'ink-testing-library';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';
import { FactoryPaths } from '../paths/factory-paths.js';
import { FakeFactoryApp, taskView } from '../testing/fake-factory-app.js';
import { App } from './app.js';
import { KEY_BINDINGS } from './key-bindings.js';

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
      taskView('T-001', { status: 'running' }),
      taskView('T-002', { status: 'done' }),
      taskView('T-003', { status: 'awaiting_gate' }),
      taskView('T-004', { status: 'paused' }),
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
    const { app, instance } = renderApp([taskView('T-001', { status: 'running' }), taskView('T-002', { status: 'awaiting_gate' })]);
    await settle();

    instance.stdin.write('\r');
    await settle();

    expect(app.approve).toHaveBeenCalledWith('T-002');
    expect(instance.lastFrame()).toContain('Approved T-002.');
    instance.unmount();
  });

  it('sends a one-line reply typed after r', async () => {
    const { app, instance } = renderApp([taskView('T-001', { status: 'awaiting_gate' })]);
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
    const { instance } = renderApp([taskView('T-001', { status: 'running' })]);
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
