import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';

import type { RunRecord } from '../../tasks/task-state.js';

import { FactoryPaths } from '../../paths/factory-paths.js';
import { readFixture } from '../../runners/testing/run-request-factory.js';
import { BriefFixture } from '../../testing/brief-fixture.js';
import { EngineFixtures } from '../../testing/engine-fixtures.js';
import { agentRun, FakeFactoryApp, taskView } from '../../testing/fake-factory-app.js';
import { requiredValue } from '../../testing/required-value.js';
import { TastingWorkflow } from '../../testing/tasting-workflow.js';
import { RunChatCache } from '../../views/run-chat-cache.js';
import { RunLogLinkScanner } from '../../views/run-log-link-scanner.js';
import { readDetailPane, readTaskDetail } from './task-detail-data.js';

describe('the detail pane of a task at a stage with several personas', () => {
  it('shows why the task stopped and the log of the last persona that ran', async () => {
    const h = TastingWorkflow.harness();
    const task = await TastingWorkflow.failedTask(h);
    const view = h.app.getTask(task.id);

    const detail = readTaskDetail(h.app, view);

    const pane = readDetailPane(h.app, {
      view,
      files: detail.files,
      chats: new RunChatCache(h.app),
      links: new RunLogLinkScanner(h.app),
    });

    expect(detail.files).toEqual(expect.arrayContaining(['salt.md', 'heat.md', 'sour.md']));
    expect(detail.logLines.join('\n')).toContain('sour notes');
    expect(pane.attention).toMatchObject({ kind: 'stopped', stage: 'taste', reason: 'salt exited with code 2' });
    expect(pane.briefReply).toBeUndefined();
  });
});

describe('the reply of the agent that updates the brief', () => {
  function briefReply(f: BriefFixture, taskId: string) {
    const { app } = f.h;
    const sources = { files: [], chats: new RunChatCache(app), links: new RunLogLinkScanner(app) };

    return readDetailPane(app, { view: app.getTask(taskId), ...sources }).briefReply;
  }

  it('is what the last run said, once no message waits', async () => {
    const f = new BriefFixture();
    const { id } = f.queued();
    expect(briefReply(f, id)).toBeUndefined();

    f.h.runner.enqueue(BriefFixture.answer('One.'), BriefFixture.answer('Two.'));
    await f.talk(id, 'First.');
    await f.talk(id, 'Second.');
    expect(briefReply(f, id)).toEqual({ persona: 'brief-editor', text: 'Two.' });

    f.h.app.say(id, 'Third.');
    expect(briefReply(f, id)).toBeUndefined();
  });

  it('is gone once the task has started', async () => {
    const f = new BriefFixture();
    const { id } = f.queued();
    f.h.runner.enqueue(BriefFixture.answer('One.'));
    await f.talk(id, 'First.');

    f.save(id, { status: 'running' });

    expect(briefReply(f, id)).toBeUndefined();
  });

  it('reads the findings of every persona', async () => {
    const h = TastingWorkflow.harness();

    const task = await TastingWorkflow.failedTask(h, {
      salt: { exitCode: 2, notes: '## Findings\n1. too salty' },
      heat: { notes: '## Findings\n1. too hot' },
    });

    const view = h.app.getTask(task.id);

    const { files } = readTaskDetail(h.app, view);

    const pane = readDetailPane(h.app, {
      view,
      files,
      chats: new RunChatCache(h.app),
      links: new RunLogLinkScanner(h.app),
    });

    expect(pane.attention).toMatchObject({
      evidence: {
        kind: 'findings',
        files: [
          { file: 'salt.md', lines: ['1. too salty'] },
          { file: 'heat.md', lines: ['1. too hot'] },
        ],
      },
    });
  });
});

describe('the links of a task made from a ticket', () => {
  it('include the ticket', () => {
    const { h } = new BriefFixture();
    const ticket = { source: 'Linear', id: 'ENG-123', url: 'https://linear.app/acme/issue/ENG-123' };
    const { task } = h.app.newTask({ title: 'Fix login', brief: '', after: [], hold: { source: 'cli' }, ticket });

    const pane = readDetailPane(h.app, {
      view: h.app.getTask(task.id),
      files: [],
      chats: new RunChatCache(h.app),
      links: new RunLogLinkScanner(h.app),
    });

    expect(pane.artifacts.links).toEqual([{ label: 'Linear ENG-123', url: ticket.url }]);
  });
});

describe('the log title', () => {
  function logTitle(run: Partial<RunRecord>): string {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-log-title-'));

    onTestFinished(() => {
      fs.rmSync(root, { recursive: true, force: true });
    });

    const record = EngineFixtures.run({ stage: 'build', runId: 'r4', startedAt: '2026-01-01T10:00:00.000Z', ...run });
    const view = taskView('T-001', { status: 'running', runs: [record] });

    return readTaskDetail(new FakeFactoryApp(new FactoryPaths(root), [view]), view).logTitle;
  }

  it('names the model and effort of a persona run, and no model for a command', () => {
    expect(logTitle({ model: 'sonnet', effort: 'low' })).toBe('Log: build (r4), model sonnet (low)');
    expect(logTitle({ kind: 'command' })).toBe('Log: build (r4)');
  });
});

describe('the log tail of a claude run', () => {
  function toolUse(id: string, atMs: number): string {
    return JSON.stringify({
      fac_ts: atMs,
      type: 'assistant',
      message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command: id } }] },
    });
  }

  function toolResult(id: string, atMs: number): string {
    return JSON.stringify({
      fac_ts: atMs,
      type: 'user',
      message: { content: [{ type: 'tool_result', tool_use_id: id }] },
    });
  }

  function logTail(raws: readonly string[]): readonly string[] {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-log-tail-'));

    onTestFinished(() => {
      fs.rmSync(root, { recursive: true, force: true });
    });

    const run = agentRun('r1', { stage: 'build', persona: 'builder', startedAt: '2026-01-01T10:00:00.000Z' });
    const view = taskView('T-001', { status: 'running', runs: [run] });
    const app = new FakeFactoryApp(new FactoryPaths(root), [view]).parseLogsLikeRunners();
    const file = path.join(app.paths.taskDir('T-001'), run.logPath);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, raws.map(raw => `${raw}\n`).join(''));

    return readTaskDetail(app, view).logLines;
  }

  it('shows how long each finished tool call took', () => {
    expect(logTail(readFixture('claude-timed.ndjson'))).toEqual([
      'tool: Grep TODO',
      'Running the tests. | tool: Bash pnpm test (2.4s)',
      'tool: Read src/app.ts',
    ]);
  });

  it('shows no duration for a call whose start is outside the window', () => {
    const filler = Array.from({ length: 400 }, () => JSON.stringify({ type: 'rate_limit_event' }));

    const lines = logTail([
      toolUse('early', 0),
      ...filler,
      toolUse('late', 1000),
      toolResult('early', 1500),
      toolResult('late', 2000),
    ]);

    expect(lines).toEqual(['tool: Bash late (1.0s)']);
  });
});

describe('the log tail of a command run', () => {
  it('leads each timed line with its UTC clock time', () => {
    const f = new BriefFixture();
    const { id } = f.queued();

    const run = EngineFixtures.run({
      kind: 'command',
      stage: 'sketch',
      runId: 'r1',
      startedAt: '2026-12-17T21:09:00.000Z',
    });

    f.save(id, { runs: [run] });
    const file = path.join(f.h.app.paths.taskDir(id), requiredValue(run.logPath, 'logPath'));
    fs.mkdirSync(path.dirname(file), { recursive: true });

    const lines = [
      { stream: 'stdout', text: 'installing', at: '2026-12-17T21:09:05.123Z' },
      { stream: 'stderr', text: 'warning: peer dependency', at: '2026-12-17T21:09:07.000Z' },
      { stream: 'stdout', text: 'done' },
    ];

    fs.writeFileSync(file, lines.map(line => `${JSON.stringify(line)}\n`).join(''));

    const { logLines } = readTaskDetail(f.h.app, f.h.app.getTask(id));

    expect(logLines).toEqual(['21:09:05 installing', '21:09:07 stderr: warning: peer dependency', 'done']);
  });
});
