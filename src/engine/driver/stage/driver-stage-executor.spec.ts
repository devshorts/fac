import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { DriverHarness } from '../../../testing/driver-harness.js';

const harnesses: DriverHarness[] = [];

afterEach(async () => {
  await Promise.all(harnesses.splice(0).map(created => created.dispose()));
});

describe('StageExecutor cleanup', () => {
  it('ends the cleanup run with exit code 1 when removing the worktree throws', async () => {
    const h = DriverHarness.create({
      workflow: { stages: [{ name: 'cleanup', description: 'Clean up', action: 'cleanup' }] },
      personas: [],
    });

    harnesses.push(h);
    const task = h.newTask();
    fs.writeFileSync(path.join(h.repo.paths.absolute(task.worktree), '.git'), 'gitdir: /nonexistent/worktree\n');

    const failed = await h.drive(task.id);

    expect(failed.status).toBe('failed');
    expect(failed.runs).toHaveLength(1);
    expect(failed.runs[0]).toMatchObject({ kind: 'cleanup', exitCode: 1 });
    expect(failed.runs[0]?.endedAt).toBeDefined();

    expect(failed.runs[0]?.durationMs).toBe(
      Date.parse(failed.runs[0]?.endedAt ?? '') - Date.parse(failed.runs[0]?.startedAt ?? '')
    );
  });
});

describe('StageExecutor persona stage reads and writes', () => {
  function stageWritesHarness(): DriverHarness {
    const h = DriverHarness.create({
      workflow: {
        stages: [{ name: 'scan', description: 'Scan', persona: 'scout', reads: ['brief.md'], writes: ['scan.md'] }],
      },
      personas: [
        { name: 'scout', description: 'Scouts', prompt: 'You scout.', reads: ['notes.md'], writes: ['report.md'] },
      ],
    });

    harnesses.push(h);

    return h;
  }

  it('lists the stage files, not the persona files, in the prompt', async () => {
    const h = stageWritesHarness();
    const task = h.newTask();
    h.runner.enqueue({ turns: [{ text: 'Scanned.', files: { 'scan.md': 'facts' } }] });

    const done = await h.drive(task.id);

    const message = h.runner.runs[0]?.request.firstMessage ?? '';
    expect(done.status).toBe('done');
    expect(message).toContain(path.join(h.repo.paths.taskDir(task.id), 'scan.md'));
    expect(message).toContain(path.join(h.repo.paths.taskDir(task.id), 'brief.md'));
    expect(message).not.toContain('report.md');
    expect(message).not.toContain('notes.md');
  });

  it('fails the stage when a stage-level write is missing', async () => {
    const h = stageWritesHarness();
    const task = h.newTask();
    h.runner.enqueue({ turns: [{ text: 'Wrote the persona file only.', files: { 'report.md': 'x' } }] });

    const blocked = await h.drive(task.id);

    expect(blocked).toMatchObject({ status: 'blocked', note: 'scout did not write scan.md' });
  });
});
