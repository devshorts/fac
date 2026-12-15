import os from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';

import { processEnvironment } from '../../env/process.environment.js';
import { NodeProcessLauncher } from '../../process/node-process-launcher.js';
import { processGroupMembers } from './process-group-probe.js';

const cwd = os.tmpdir();

describe('processGroupMembers', () => {
  const launcher = new NodeProcessLauncher({ environment: processEnvironment(), killGraceMs: 300 });

  afterEach(async () => {
    await launcher.killAll();
  });

  it('lists the leader and its background child until the group is killed', async () => {
    const child = launcher.spawn('sh', ['-c', 'sleep 30 & wait'], { cwd });
    await waitFor(() => processGroupMembers(child.pid).length === 2);

    expect(processGroupMembers(child.pid)).toContain(child.pid);

    await child.kill();

    expect(processGroupMembers(child.pid)).toEqual([]);
  });

  it('returns no pids for a group with no processes', async () => {
    const child = launcher.spawn('sh', ['-c', 'exit 0'], { cwd });
    await child.exited;

    expect(processGroupMembers(child.pid)).toEqual([]);
  });
});

async function waitFor(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (condition()) {
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error('condition never became true');
}
