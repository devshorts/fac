import { describe, expect, it, onTestFinished } from 'vitest';

import { DriverHarness } from '../../testing/driver-harness.js';
import { TastingWorkflow } from '../../testing/tasting-workflow.js';
import { RunLogLinkScanner } from '../../views/run-log-link-scanner.js';
import { readDetailPane, readTaskDetail } from './task-detail-data.js';

describe('the detail pane of a task at a stage with several personas', () => {
  it('shows why the task stopped and the log of the last persona that ran', async () => {
    const h = DriverHarness.create(new TastingWorkflow().input());

    onTestFinished(() => {
      h.dispose();
    });

    const task = await TastingWorkflow.failedTask(h);
    const view = h.app.getTask(task.id);

    const detail = readTaskDetail(h.app, view);
    const pane = readDetailPane(h.app, { view, files: detail.files, links: new RunLogLinkScanner(h.app) });

    expect(detail.files).toEqual(expect.arrayContaining(['salt.md', 'heat.md', 'sour.md']));
    expect(detail.logLines.join('\n')).toContain('sour notes');
    expect(pane.attention).toMatchObject({ kind: 'stopped', stage: 'taste', reason: 'salt exited with code 2' });
  });
});
