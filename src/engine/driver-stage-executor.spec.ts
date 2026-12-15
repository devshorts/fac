import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { DriverHarness } from '../testing/driver-harness.js';

const harnesses: DriverHarness[] = [];

afterEach(() => {
  harnesses.splice(0).forEach((created) => created.dispose());
});

describe('StageExecutor cleanup', () => {
  it('ends the cleanup run with exit code 1 when removing the worktree throws', async () => {
    const h = DriverHarness.create({ workflow: { stages: [{ name: 'cleanup', description: 'Clean up', action: 'cleanup' }] }, personas: [] });
    harnesses.push(h);
    const task = h.newTask();
    fs.writeFileSync(path.join(h.repo.paths.absolute(task.worktree), '.git'), 'gitdir: /nonexistent/worktree\n');

    const failed = await h.drive(task.id);

    expect(failed.status).toBe('failed');
    expect(failed.runs).toHaveLength(1);
    expect(failed.runs[0]).toMatchObject({ kind: 'cleanup', exitCode: 1 });
    expect(failed.runs[0]?.endedAt).toBeDefined();
    expect(failed.runs[0]?.durationMs).toBe(Date.parse(failed.runs[0]?.endedAt ?? '') - Date.parse(failed.runs[0]?.startedAt ?? ''));
  });
});
