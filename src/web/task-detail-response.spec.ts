import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { configForTask } from '../engine/workflow/task-workflow.js';
import { FactoryPaths } from '../paths/factory-paths.js';
import { agentRun, FakeFactoryApp, taskView, tuiTestConfig } from '../testing/fake-factory-app.js';
import { RunTimes } from '../testing/run-times.js';
import { ShippedConfig } from '../testing/shipped-config.js';
import { HOSTILE_BRIEF, WebFixture } from '../testing/web-fixture.js';
import { RunLogCaches } from './run-log-caches.js';
import { buildTaskDetailResponse } from './task-detail-response.js';
import { BRIEF_LINES } from './web-api-contracts.js';

describe('buildTaskDetailResponse', () => {
  let fixture: WebFixture;

  beforeAll(async () => {
    fixture = await WebFixture.create();
  });

  afterAll(async () => {
    await fixture.dispose();
  });

  function detail(taskId: string) {
    return buildTaskDetailResponse(fixture.app, new RunLogCaches(fixture.app), {
      view: fixture.app.getTask(taskId),
      now: RunTimes.at(0),
    });
  }

  it('carries the row, brief, files, chat tail and stats of a gated task', () => {
    const gated = detail('T-001');

    expect(gated.next?.kind).toBe('approve');
    expect(gated.briefMarkdown).toContain('Let users log in.');
    expect(gated.files).toEqual(['brief.md', 'questions.md']);

    expect(gated.chatTail.map(entry => (entry.kind === 'agent' ? entry.item.text : entry.type))).toContain(
      'Wrote the questions.\nNEEDS_HUMAN: YES'
    );

    expect(gated.stats.taskId).toBe('T-001');
    expect(gated.stats.total.runs).toBeGreaterThan(0);
    expect(gated.session).toBeDefined();
  });

  it('passes raw HTML in the brief through as markdown source', () => {
    expect(detail('T-003').briefMarkdown).toBe(HOSTILE_BRIEF.trimEnd());
  });
});

describe('buildTaskDetailResponse over files', () => {
  let root: string;
  let app: FakeFactoryApp;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-detail-'));
    app = new FakeFactoryApp(new FactoryPaths(root), [taskView('T-001', { status: 'ready' })]);
    fs.mkdirSync(app.paths.taskDir('T-001'), { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  function write(name: string, content: string): void {
    fs.writeFileSync(path.join(app.paths.taskDir('T-001'), name), content);
  }

  function detail(now = RunTimes.at(0)) {
    return buildTaskDetailResponse(app, new RunLogCaches(app), { view: app.getTask('T-001'), now });
  }

  it('keeps the first lines of the brief and finds artifacts and decisions', () => {
    write('brief.md', Array.from({ length: BRIEF_LINES + 5 }, (_, index) => `line ${index + 1}`).join('\n'));
    write('design.md', 'Design canvas: https://claude.ai/artifact/K8oZ\n');
    write('decisions.md', '- Tabs, not a modal (designer)\n');
    app.inbox.set('T-001', [{ type: 'approve', stage: 'plan', at: '2026-01-01T11:00:00.000Z' }]);

    const response = detail();

    expect(response.briefMarkdown.split('\n')).toHaveLength(BRIEF_LINES);
    expect(response.artifacts).toEqual([{ label: 'Design canvas', url: 'https://claude.ai/artifact/K8oZ' }]);
    expect(response.decisions).toEqual(['Approved plan (unknown)', 'Tabs, not a modal (designer)']);
    expect(response.chatTail.map(entry => entry.kind)).toEqual(['you']);
  });

  it('shows the conversation with the brief agent in the chat', () => {
    const run = agentRun('b1', { stage: 'brief', persona: 'brief-editor', startedAt: '2026-01-01T10:00:00.000Z' });

    app = new FakeFactoryApp(app.paths, [
      taskView('T-001', { status: 'ready', briefChat: { status: 'idle', runs: [run] } }),
    ]);

    fs.mkdirSync(path.join(app.paths.taskDir('T-001'), 'runs'));
    write(run.logPath, `${JSON.stringify({ text: 'Added SSO.' })}\n`);
    app.inbox.set('T-001', [{ type: 'message', text: 'Support SSO too.', at: '2026-01-01T09:00:00.000Z' }]);

    const { chatTail } = detail();

    expect(chatTail.map(entry => (entry.kind === 'agent' ? entry.item.text : entry.text))).toEqual([
      'Support SSO too.',
      'Added SSO.',
    ]);
  });

  it('lists the recorded design canvas ahead of the scanned links, once', () => {
    app = new FakeFactoryApp(app.paths, [
      taskView('T-001', { status: 'ready', artifactUrl: 'https://claude.ai/artifact/K8oZ' }),
    ]);

    write(
      'design.md',
      'Design canvas: https://claude.ai/artifact/K8oZ\nReview board: https://claude.ai/artifact/R2d2\n'
    );

    const response = detail();

    expect(response.artifacts).toEqual([
      { label: 'design canvas', url: 'https://claude.ai/artifact/K8oZ' },
      { label: 'Review board', url: 'https://claude.ai/artifact/R2d2' },
    ]);
  });

  it('lists the ticket the task was made from', () => {
    const ticket = { source: 'Linear', id: 'ENG-123', url: 'https://linear.app/acme/issue/ENG-123' };
    app = new FakeFactoryApp(app.paths, [taskView('T-001', { status: 'ready', ticket })]);

    expect(detail().artifacts).toEqual([{ label: 'Linear ENG-123', url: ticket.url }]);
  });

  it('orders the stats and timeline of an onboard task by the onboarding workflow', () => {
    const config = { ...tuiTestConfig(), personas: ShippedConfig.load().personas };

    const runs = [
      agentRun('r1', { stage: 'apply', persona: 'onboarder', startedAt: '2026-01-01T10:00:00.000Z' }),
      agentRun('r2', { stage: 'scan', persona: 'onboarder', startedAt: '2026-01-01T11:00:00.000Z' }),
    ];

    app = new FakeFactoryApp(
      app.paths,
      [taskView('T-001', { status: 'running', stage: 'scan', kind: 'onboard', runs })],
      config
    );

    const response = detail();

    const onboarding = configForTask(app.config, app.getTask('T-001').task).workflow.stages.map(stage => stage.name);

    expect(response.stats.stages.map(stage => stage.stage)).toEqual(['scan', 'apply']);
    expect(response.timeline.stages.map(stage => stage.stage)).toEqual(onboarding);
    expect(onboarding).not.toEqual(app.config.workflow.stages.map(stage => stage.name));
  });

  it('explains each run', () => {
    const runs = [
      RunTimes.run({ stage: 'plan', persona: 'planner', from: 0, to: 60 }),
      RunTimes.run({ stage: 'plan', persona: 'planner', from: 70, to: 80 }),
    ];

    app = new FakeFactoryApp(app.paths, [taskView('T-001', { status: 'running', stage: 'plan', runs })]);
    app.inbox.set('T-001', [{ type: 'reply', stage: 'plan', text: 'Use tabs.', at: RunTimes.iso(65) }]);

    expect(detail().runs).toEqual({
      'plan-planner-0': { outcome: 'passed', cause: { kind: 'first' } },
      'plan-planner-70': { outcome: 'passed', cause: { kind: 'reply', text: 'Use tabs.' } },
    });
  });

  describe('with an open run', () => {
    const runs = [
      RunTimes.run({ stage: 'plan', persona: 'planner', from: 0, to: 60 }),
      RunTimes.run({ stage: 'synthesize', persona: 'synthesizer', from: 70 }),
    ];

    it('times each stage up to now', () => {
      app = new FakeFactoryApp(app.paths, [taskView('T-001', { status: 'running', stage: 'synthesize', runs })]);

      const { timeline } = detail(RunTimes.at(100));

      expect(timeline.stages.map(({ stage, wallMs }) => [stage, wallMs])).toEqual([
        ['plan', 60_000],
        ['synthesize', 30_000],
        ['design', undefined],
      ]);

      expect(timeline).toMatchObject({ workingMs: 90_000, waitingMs: 10_000 });
    });

    it('counts no time for an open run without a live driver', () => {
      app = new FakeFactoryApp(app.paths, [
        taskView('T-001', { status: 'running', stage: 'synthesize', stale: true, runs }),
      ]);

      const { timeline } = detail(RunTimes.at(100));

      expect(timeline.stages[1]).toMatchObject({ wallMs: 0, runs: [{ state: 'stopped' }] });
    });
  });

  it('gives an empty brief when brief.md is missing', () => {
    const response = detail();

    expect(response.briefMarkdown).toBe('');
    expect(response.session).toBeUndefined();
  });
});
