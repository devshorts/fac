import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { text } from 'node:stream/consumers';
import { afterEach, describe, expect, it } from 'vitest';

import { processEnvironment } from '../env/process.environment.js';
import { NodeProcessLauncher } from './node-process-launcher.js';

const cwd = os.tmpdir();
const SIGTERM_EXIT = 128 + os.constants.signals.SIGTERM;
const SIGKILL_EXIT = 128 + os.constants.signals.SIGKILL;

describe('NodeProcessLauncher', () => {
  const launcher = new NodeProcessLauncher({ environment: processEnvironment(), killGraceMs: 300 });

  afterEach(async () => {
    await launcher.killAll();
  });

  it('runs a command with merged env and reports its exit code', async () => {
    const child = launcher.spawn('sh', ['-c', 'echo "$FAC_GREETING"; exit 3'], { cwd, env: { FAC_GREETING: 'hi' } });

    const [output, code] = await Promise.all([text(child.stdout), child.exited]);

    expect(output).toBe('hi\n');
    expect(code).toBe(3);
  });

  it('pipes stdin', async () => {
    const child = launcher.spawn('cat', [], { cwd });

    child.stdin.end('ping');

    expect(await text(child.stdout)).toBe('ping');
  });

  it('kills the whole process group', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-launch-'));
    const pidFile = path.join(dir, 'grandchild.pid');
    const child = launcher.spawn('sh', ['-c', `sleep 30 & echo $! > ${pidFile}; exec sleep 30`], { cwd });
    await waitFor(() => readPid(pidFile) !== undefined);
    const grandchild = readPid(pidFile) ?? 0;

    await child.kill();

    expect(await child.exited).toBe(SIGTERM_EXIT);
    await waitFor(() => !isAlive(grandchild));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('escalates to SIGKILL when SIGTERM is ignored', async () => {
    const child = launcher.spawn('sh', ['-c', 'trap "" TERM; echo ready; while true; do sleep 0.05; done'], { cwd });
    await new Promise(resolve => child.stdout.once('data', resolve));

    await child.kill();

    expect(await child.exited).toBe(SIGKILL_EXIT);
  });

  it('killAll stops every live group', async () => {
    const children = [launcher.spawn('sleep', ['30'], { cwd }), launcher.spawn('sleep', ['30'], { cwd })];

    await launcher.killAll();

    expect(await Promise.all(children.map(child => child.exited))).toEqual([SIGTERM_EXIT, SIGTERM_EXIT]);
  });

  it('killAll stops a background grandchild whose leader already exited', async () => {
    const child = launcher.spawn('sh', ['-c', 'sleep 30 >/dev/null 2>&1 & echo $!'], { cwd });
    const grandchild = Number((await text(child.stdout)).trim());
    await child.exited;

    await launcher.killAll();

    await waitFor(() => !isAlive(grandchild));
    expect(isAlive(grandchild)).toBe(false);
  });

  it('throws when the command cannot start', () => {
    expect(() => launcher.spawn('definitely-not-a-command-fac', [], { cwd })).toThrow('Could not start');
  });
});

function readPid(file: string): number | undefined {
  const raw = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : '';

  return raw === '' ? undefined : Number(raw);
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);

    return true;
  } catch {
    return false;
  }
}

async function waitFor(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (condition()) {
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error('condition never became true');
}
