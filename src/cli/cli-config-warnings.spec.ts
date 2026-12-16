import { spawnSync } from 'node:child_process';
import { expect, it, onTestFinished } from 'vitest';

import { processEnvironment } from '../env/process.environment.js';
import { BuiltCli } from '../testing/built-cli.js';
import { TempRepo } from '../testing/temp-repo.js';

it('warns once on stderr about an effort the runner has no flag for', { timeout: 120_000 }, () => {
  const cli = BuiltCli.build();

  onTestFinished(() => {
    cli.remove();
  });

  const repo = TempRepo.create({
    workflow: { stages: [{ name: 'judge', description: 'Judge', persona: 'critic' }] },
    personas: [
      { name: 'critic', description: 'Criticizes', prompt: 'Judge.', runner: 'agy', lowEffort: { effort: 'low' } },
    ],
  });

  onTestFinished(() => {
    repo.remove();
  });

  const [command, ...prefix] = cli.argv;

  const result = spawnSync(command, [...prefix, 'personas'], {
    cwd: repo.root,
    env: processEnvironment(),
    encoding: 'utf8',
  });

  expect(result.status).toBe(0);

  expect(result.stderr).toBe('warning: persona "critic": lowEffort.effort is ignored because agy has no effort flag\n');

  expect(result.stdout).toContain('critic');
  expect(result.stdout).not.toContain('warning');
});
