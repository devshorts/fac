import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { text } from 'node:stream/consumers';
import { expect, it, onTestFinished } from 'vitest';

import { processEnvironment } from '../../../env/process.environment.js';
import { BuiltCli } from '../../../testing/built-cli.js';
import { DriverHarness } from '../../../testing/driver-harness.js';

interface CliExit {
  code: number | null;
  stderr: string;
}

/** Runs the built CLI in separate processes over one temp repo; both are removed when the test ends. */
class RaceFixture {
  readonly h = DriverHarness.create({
    workflow: { stages: [{ name: 'ship', description: 'Ship', run: 'true' }] },
    personas: [],
  });
  private readonly cli = BuiltCli.build();

  constructor() {
    onTestFinished(async () => {
      this.cli.remove();
      await this.h.dispose();
    });
  }

  dependencyCount(...taskIds: string[]): number {
    return taskIds.flatMap(id => this.h.task(id).dependsOn).length;
  }

  async fac(...args: string[]): Promise<CliExit> {
    const [command, ...prefix] = this.cli.argv;

    const child = spawn(command, [...prefix, ...args], {
      cwd: this.h.repo.root,
      env: processEnvironment(),
      stdio: ['ignore', 'ignore', 'pipe'],
    });

    const [stderr] = await Promise.all([text(child.stderr), once(child, 'close')]);

    return { code: child.exitCode, stderr };
  }
}

it('lets one of two processes that add opposite dependencies succeed', { timeout: 120_000 }, async () => {
  const fixture = new RaceFixture();

  for (let round = 0; round < 5; round += 1) {
    const first = fixture.h.newTask('First').id;
    const second = fixture.h.newTask('Second').id;

    const exits = await Promise.all([
      fixture.fac('queue', 'after', first, second),
      fixture.fac('queue', 'after', second, first),
    ]);

    expect(exits.map(exit => exit.code).toSorted()).toEqual([0, 1]);
    expect(exits.find(exit => exit.code === 1)?.stderr).toContain('would form a cycle.');
    expect(fixture.dependencyCount(first, second)).toBe(1);
  }
});
