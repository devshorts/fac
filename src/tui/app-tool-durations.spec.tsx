import { describe, expect, it, onTestFinished } from 'vitest';

import type { RunnerKind } from '../config/schema.js';

import { readFixture } from '../runners/testing/run-request-factory.js';
import { agentRun, taskView } from '../testing/fake-factory-app.js';
import { pane, row, treeOf } from '../testing/layout-trees.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';

const CHAT_AND_LOG = treeOf(['Work', row(pane('chat'), pane('log'))]);

/** The TUI over one run of `runner` whose log is `fixture`, with Chat and Log side by side; tools expanded in Chat. */
async function timedRun(runner: RunnerKind, fixture: string): Promise<{ chat: string[]; log: string[] }> {
  const run = {
    ...agentRun('r1', { stage: 'build', persona: 'builder', startedAt: '2026-01-01T10:00:00.000Z' }),
    runner,
  };

  const h = TuiHarness.create([taskView('T-001', { status: 'running', runs: [run] })], {
    layout: CHAT_AND_LOG,
    size: { columns: 160, rows: 40 },
  });

  onTestFinished(() => {
    h.dispose();
  });

  h.app.parseLogsLikeRunners();
  h.writeRawRunLog('T-001', run, readFixture(fixture));
  await h.start();
  await h.press(KEYS.enter, KEYS.down, KEYS.tab);

  const lines = h.frame().split('\n');

  return { chat: lines.map(line => line.slice(0, 80)), log: lines.map(line => line.slice(80)) };
}

function shows(lines: readonly string[], text: string): boolean {
  return lines.some(line => line.includes(text));
}

describe('tool call durations', () => {
  it('shows how long a claude tool call took in the Log and in Chat', async () => {
    const { chat, log } = await timedRun('claude', 'claude-timed.ndjson');

    expect(shows(log, 'tool: Bash pnpm test (2.4s)')).toBe(true);
    expect(shows(chat, 'tool: Bash pnpm test (2.4s)')).toBe(true);
    expect(shows(chat, 'tool: Read src/app.ts')).toBe(true);
    expect(shows(chat, 'tool: Read src/app.ts (')).toBe(false);
    expect(shows(log, 'tool: Grep TODO (')).toBe(false);
  });

  it('shows how long an agy tool step took in the Log and in Chat', async () => {
    const { chat, log } = await timedRun('agy', 'agy-timed.ndjson');

    expect(shows(log, 'tool: view_file plan.md (2.4s)')).toBe(true);
    expect(shows(log, 'tool: run_command pnpm test (350ms)')).toBe(true);
    expect(shows(chat, 'tool: view_file (2.4s)')).toBe(true);
    expect(shows(chat, 'tool: run_command (350ms)')).toBe(true);
    expect(shows(chat, 'tool: list_dir (')).toBe(false);
  });
});
