import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FactoryPaths } from '../../paths/factory-paths.js';
import { agentRun, FakeFactoryApp } from '../../testing/fake-factory-app.js';
import { RunChatCache } from './run-chat-cache.js';

const RUN = agentRun('r1', { stage: 'plan', persona: 'planner', startedAt: '2026-01-01T10:00:00.000Z' });

describe('RunChatCache', () => {
  let root: string;
  let app: FakeFactoryApp;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-chat-'));
    app = new FakeFactoryApp(new FactoryPaths(root), []);
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  function appendLog(text: string): void {
    const file = path.join(app.paths.taskDir('T-001'), RUN.logPath);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, text);
  }

  it('reads new log lines on each call and keeps what it parsed before', () => {
    const cache = new RunChatCache(app);
    appendLog(`${JSON.stringify({ text: 'one' })}\n{"text":`);

    expect(cache.read('T-001', [RUN])).toEqual([{ run: RUN, items: [{ kind: 'text', text: 'one' }] }]);

    appendLog(`"two"}\n`);

    expect(cache.read('T-001', [RUN])[0]?.items).toEqual([
      { kind: 'text', text: 'one' },
      { kind: 'text', text: 'two' },
    ]);
  });

  it('skips runs without a runner and runs with no log yet', () => {
    const cache = new RunChatCache(app);

    expect(cache.read('T-001', [{ ...RUN, runner: undefined }, RUN])).toEqual([{ run: RUN, items: [] }]);
  });
});
