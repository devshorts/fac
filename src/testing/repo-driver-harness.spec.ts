import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { probePid } from '../tasks/pid-lock-file.js';
import { DriverHarness } from './driver-harness.js';

/** A harness over one command stage, which the test disposes itself. */
function commandHarness(run: string): DriverHarness {
  return DriverHarness.create({ workflow: { stages: [{ name: 'work', description: 'Work', run }] }, personas: [] });
}

/** The pid the stage's command wrote to the task folder, once it is there. */
function writtenPid(h: DriverHarness, taskId: string): Promise<number> {
  return vi.waitFor(
    () => {
      const pid = Number(h.taskFile(taskId, 'pid'));
      expect(pid).toBeGreaterThan(0);

      return pid;
    },
    { timeout: 10_000 }
  );
}

/** An absolute path outside any harness repository, so it outlives dispose(). */
function markerPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-marker-'));

  onTestFinished(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  return path.join(dir, 'next-started');
}

function recordUnhandledRejections(): unknown[] {
  const rejections: unknown[] = [];

  const record = (reason: unknown): void => {
    rejections.push(reason);
  };

  process.on('unhandledRejection', record);

  onTestFinished(() => {
    process.off('unhandledRejection', record);
  });

  return rejections;
}

describe('RepoDriverHarness.dispose', () => {
  it('stops a running shell command before it deletes the repository', async () => {
    const rejections = recordUnhandledRejections();
    const h = commandHarness('echo $$ > "$FAC_TASK_DIR/pid"; for _ in $(seq 400); do echo tick; sleep 0.05; done');
    const task = h.newTask();
    const settled = vi.fn();
    const drive = h.drive(task.id).finally(settled);
    const pid = await writtenPid(h, task.id);

    await h.dispose();

    expect(probePid(pid)).toBe(false);
    expect(fs.existsSync(h.repo.root)).toBe(false);
    expect(settled).toHaveBeenCalledOnce();
    await expect(drive).resolves.toMatchObject({ stage: 'work' });
    expect(rejections).toEqual([]);
  });

  it('starts no further stage of a driveApp() drive', async () => {
    const marker = markerPath();
    // The trap makes the killed stage pass, so a driver that is not halted goes on to the next stage.
    const work = 'trap \'exit 0\' TERM; echo $$ > "$FAC_TASK_DIR/pid"; while :; do sleep 0.05; done';

    const h = DriverHarness.create({
      workflow: {
        stages: [
          { name: 'work', description: 'Work', run: work },
          { name: 'next', description: 'Next', run: `touch '${marker}'` },
        ],
      },
      personas: [],
    });

    const task = h.newTask();
    const drive = h.driveApp(task.id);
    const pid = await writtenPid(h, task.id);

    await h.dispose();

    expect(fs.existsSync(marker)).toBe(false);
    await expect(drive).resolves.toMatchObject({ task: { stage: 'work' } });
    expect(probePid(pid)).toBe(false);
  });

  it('kills a background child of a finished command', async () => {
    const h = commandHarness('sleep 30 >/dev/null 2>&1 & echo $! > "$FAC_TASK_DIR/pid"');
    const task = h.newTask();
    await h.drive(task.id);
    const pid = await writtenPid(h, task.id);
    expect(probePid(pid)).toBe(true);

    await h.dispose();

    expect(probePid(pid)).toBe(false);
  });

  it('rejects a drive that starts after it', async () => {
    const h = commandHarness('true');
    const task = h.newTask();

    await h.dispose();

    await expect(h.drive(task.id)).rejects.toThrow('disposed');
  });
});
