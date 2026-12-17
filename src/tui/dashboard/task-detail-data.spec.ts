import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';

import type { RunRecord } from '../../tasks/task-state.js';

import { FactoryPaths } from '../../paths/factory-paths.js';
import { EngineFixtures } from '../../testing/engine-fixtures.js';
import { FakeFactoryApp, taskView } from '../../testing/fake-factory-app.js';
import { TastingWorkflow } from '../../testing/tasting-workflow.js';
import { RunLogLinkScanner } from '../../views/run-log-link-scanner.js';
import { readDetailPane, readTaskDetail } from './task-detail-data.js';

describe('the detail pane of a task at a stage with several personas', () => {
  it('shows why the task stopped and the log of the last persona that ran', async () => {
    const h = TastingWorkflow.harness();
    const task = await TastingWorkflow.failedTask(h);
    const view = h.app.getTask(task.id);

    const detail = readTaskDetail(h.app, view);
    const pane = readDetailPane(h.app, { view, files: detail.files, links: new RunLogLinkScanner(h.app) });

    expect(detail.files).toEqual(expect.arrayContaining(['salt.md', 'heat.md', 'sour.md']));
    expect(detail.logLines.join('\n')).toContain('sour notes');
    expect(pane.attention).toMatchObject({ kind: 'stopped', stage: 'taste', reason: 'salt exited with code 2' });
  });

  it('reads the findings of every persona', async () => {
    const h = TastingWorkflow.harness();

    const task = await TastingWorkflow.failedTask(h, {
      salt: { exitCode: 2, notes: '## Findings\n1. too salty' },
      heat: { notes: '## Findings\n1. too hot' },
    });

    const view = h.app.getTask(task.id);

    const { files } = readTaskDetail(h.app, view);
    const pane = readDetailPane(h.app, { view, files, links: new RunLogLinkScanner(h.app) });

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
