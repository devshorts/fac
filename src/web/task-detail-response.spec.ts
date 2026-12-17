import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { FactoryPaths } from '../paths/factory-paths.js';
import { agentRun, FakeFactoryApp, taskView, tuiTestConfig } from '../testing/fake-factory-app.js';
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
    return buildTaskDetailResponse(fixture.app, new RunLogCaches(fixture.app), fixture.app.getTask(taskId));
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

  it('keeps the first lines of the brief and finds artifacts and decisions', () => {
    write('brief.md', Array.from({ length: BRIEF_LINES + 5 }, (_, index) => `line ${index + 1}`).join('\n'));
    write('design.md', 'Design canvas: https://claude.ai/artifact/K8oZ\n');
    write('decisions.md', '- Tabs, not a modal (designer)\n');
    app.inbox.set('T-001', [{ type: 'approve', stage: 'plan', at: '2026-01-01T11:00:00.000Z' }]);

    const response = buildTaskDetailResponse(app, new RunLogCaches(app), app.getTask('T-001'));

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

    const { chatTail } = buildTaskDetailResponse(app, new RunLogCaches(app), app.getTask('T-001'));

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

    const response = buildTaskDetailResponse(app, new RunLogCaches(app), app.getTask('T-001'));

    expect(response.artifacts).toEqual([
      { label: 'design canvas', url: 'https://claude.ai/artifact/K8oZ' },
      { label: 'Review board', url: 'https://claude.ai/artifact/R2d2' },
    ]);
  });

  it('orders the stats of an onboard task by the onboarding workflow', () => {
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

    const response = buildTaskDetailResponse(app, new RunLogCaches(app), app.getTask('T-001'));

    expect(response.stats.stages.map(stage => stage.stage)).toEqual(['scan', 'apply']);
  });

  it('gives an empty brief when brief.md is missing', () => {
    const response = buildTaskDetailResponse(app, new RunLogCaches(app), app.getTask('T-001'));

    expect(response.briefMarkdown).toBe('');
    expect(response.session).toBeUndefined();
  });
});
