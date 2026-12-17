import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';

import { pollUntil } from '../env/poll-until.js';
import { processEnvironment } from '../env/process.environment.js';
import { systemEnv } from '../env/runtime-env.js';
import { systemTimerScheduler } from '../env/timer-scheduler.js';
import { FileTaskStore } from '../tasks/file-task-store.js';
import { BuiltCli } from '../testing/built-cli.js';
import { TempRepo } from '../testing/temp-repo.js';

const API_KEY = 'lin_api_not_for_agents';

/** The built CLI over a repo whose only stage writes its environment to the task folder. */
class EnvDumpCli {
  readonly repo = TempRepo.create({
    workflow: { stages: [{ name: 'dump', description: 'Dump env', run: 'env > "$FAC_TASK_DIR/env.txt"' }] },
    personas: [],
  });

  private readonly cli = BuiltCli.build();

  constructor() {
    onTestFinished(() => {
      this.cli.remove();
      this.repo.remove();
    });
  }

  /** Runs fac with `key` in LINEAR_API_KEY, or without the variable. */
  run(key: string | undefined, ...args: string[]): SpawnSyncReturns<string> {
    const [command, ...prefix] = this.cli.argv;

    return spawnSync(command, [...prefix, ...args], {
      cwd: this.repo.root,
      encoding: 'utf8',
      env: { ...processEnvironment(), LINEAR_API_KEY: key },
    });
  }
}

function filesUnder(dir: string): { name: string; text: string }[] {
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => ({ name: entry.name, text: fs.readFileSync(path.join(entry.parentPath, entry.name), 'utf8') }));
}

describe('LINEAR_API_KEY', () => {
  it('is asked for in one line when fac --linear has none', { timeout: 120_000 }, () => {
    const cli = new EnvDumpCli();

    const result = cli.run(undefined, '--linear', 'ENG-123');

    expect(result.status).toBe(1);

    expect(result.stderr).toBe('LINEAR_API_KEY is not set. Export a Linear API key in it and run the command again.\n');

    expect(result.stdout).toBe('');
    expect(fs.existsSync(cli.repo.paths.taskDir('T-001'))).toBe(false);
  });

  it('reaches no stage and no task file', { timeout: 120_000 }, async () => {
    const cli = new EnvDumpCli();
    const store = new FileTaskStore(cli.repo.paths, systemEnv);

    expect(cli.run(API_KEY, 'new', 'X').status).toBe(0);

    const done = await pollUntil(
      { env: systemEnv, timers: systemTimerScheduler },
      {
        until: () => store.load('T-001').status === 'done' && !store.isDriverAlive('T-001'),
        everyMs: 100,
        timeoutMs: 40_000,
      }
    );

    const files = filesUnder(cli.repo.paths.taskDir('T-001'));

    expect(done).toBe(true);
    expect(files.find(file => file.name === 'env.txt')?.text).toContain('FAC_TASK_ID=T-001');
    expect(files.filter(file => file.text.includes(API_KEY))).toEqual([]);
  });
});
