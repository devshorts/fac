import { spawn } from 'node:child_process';
import os from 'node:os';
import { text } from 'node:stream/consumers';
import { describe, expect, it } from 'vitest';

import { ChildGroup } from './child-group.js';

describe('ChildGroup', () => {
  function spawnGroup(script: string): ChildGroup {
    const child = spawn('sh', ['-c', script], { cwd: os.tmpdir(), detached: true, stdio: 'pipe' });

    return new ChildGroup(child, child.pid ?? 0, 300);
  }

  it('kill() stops a background grandchild after the leader exited', async () => {
    const group = spawnGroup('sleep 30 >/dev/null 2>&1 & echo $!');
    const grandchild = Number((await text(group.stdout)).trim());
    expect(await group.exited).toBe(0);
    expect(isAlive(grandchild)).toBe(true);

    await group.kill();

    await expect(waitForDeath(grandchild)).resolves.toBe(true);
  });

  it('kill() escalates to SIGKILL for an orphan that ignores SIGTERM', async () => {
    const group = spawnGroup(
      'sh -c \'trap "" TERM; for i in $(seq 1 100); do sleep 0.05; done\' >/dev/null 2>&1 & echo $!'
    );

    const grandchild = Number((await text(group.stdout)).trim());
    await group.exited;

    await group.kill();

    await expect(waitForDeath(grandchild)).resolves.toBe(true);
  });

  it('gone resolves once the last group member exits on its own', async () => {
    const group = spawnGroup('sleep 0.2 >/dev/null 2>&1 &');
    await group.exited;

    await expect(group.gone).resolves.toBeUndefined();
  });
});

async function waitForDeath(pid: number): Promise<boolean> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (!isAlive(pid)) {
      return true;
    }
    await new Promise(resolve => setTimeout(resolve, 20));
  }

  return false;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);

    return true;
  } catch {
    return false;
  }
}
