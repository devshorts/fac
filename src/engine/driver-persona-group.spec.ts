import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';

import type { RunRecord, TaskState } from '../tasks/task-state.js';

import { DriverHarness } from '../testing/driver-harness.js';
import { type TastingOptions, TastingWorkflow } from '../testing/tasting-workflow.js';

const { cook, serve, taste, tasteRound } = TastingWorkflow;

function tasting(options: TastingOptions = {}): DriverHarness {
  const h = DriverHarness.create(new TastingWorkflow(options).input());

  onTestFinished(() => {
    h.dispose();
  });

  return h;
}

function stages(task: TaskState): string[] {
  return task.runs.map(run => run.stage);
}

function tasters(task: TaskState): (string | undefined)[] {
  return task.runs.filter(run => run.stage === 'taste').map(run => run.persona);
}

describe('a stage with several personas', () => {
  it('passes only after every persona has run and passed', async () => {
    const h = tasting();
    const task = h.newTask();
    h.runner.enqueue(cook(), ...tasteRound(), serve());

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(stages(done)).toEqual(['cook', 'taste', 'taste', 'taste', 'plate', 'serve']);
    expect(tasters(done)).toEqual(['salt', 'heat', 'sour']);
  });

  it.each([
    { failing: 'only salt', fails: ['salt'] },
    { failing: 'every persona', fails: ['salt', 'heat', 'sour'] },
  ] as const)('sends cook the files of all three once when $failing fails', async ({ fails }) => {
    const h = tasting();
    const task = h.newTask();
    const verdicts = Object.fromEntries(fails.map(taster => [taster, { verdict: 'FAIL' as const }]));
    h.runner.enqueue(cook(), ...tasteRound(verdicts), cook(), ...tasteRound(), serve());

    const done = await h.drive(task.id);

    expect(done).toMatchObject({ status: 'done', loops: { taste: 1 } });
    expect(stages(done).filter(stage => stage === 'cook')).toHaveLength(2);

    const secondCook = h.runner.runs[4]?.request.firstMessage;
    expect(secondCook).toContain('## salt.md\n\nsalt notes');
    expect(secondCook).toContain('## heat.md\n\nheat notes');
    expect(secondCook).toContain('## sour.md\n\nsour notes');
    expect(secondCook).toContain('salt verdict FAIL');
  });

  it('leaves out a file that a persona wrote only in an earlier round', async () => {
    const h = tasting();
    const task = h.newTask();

    const touchHeat = () => {
      const ahead = new Date(h.env.now().getTime() + 60_000);
      fs.utimesSync(path.join(h.repo.paths.taskDir(task.id), 'heat.md'), ahead, ahead);
    };

    h.runner.enqueue(
      cook(),
      ...tasteRound({ heat: { verdict: 'FAIL', notes: 'round one is burnt' } }),
      cook({ during: touchHeat }),
      taste('salt', { notes: 'round two salt' }),
      { turns: [{ text: 'Forgot the file.\nVERDICT: PASS' }] },
      taste('sour')
    );

    const blocked = await h.drive(task.id);

    expect(blocked).toMatchObject({ status: 'blocked', note: 'heat did not write heat.md (failed 2 times)' });
    expect(blocked.lastFailure?.context).toContain('round two salt');
    expect(blocked.lastFailure?.context).not.toContain('round one is burnt');
  });

  it('blocks after the last loop with a note that names only the personas that failed', async () => {
    const h = tasting();
    const task = h.newTask();
    const round = tasteRound({ salt: { verdict: 'FAIL' }, sour: { verdict: 'FAIL' } });
    h.runner.enqueue(cook(), ...round, cook(), ...round);

    const blocked = await h.drive(task.id);

    expect(blocked).toMatchObject({
      status: 'blocked',
      stage: 'taste',
      note: 'salt verdict FAIL; sour verdict FAIL (failed 2 times)',
    });

    expect(tasters(blocked)).toEqual(['salt', 'heat', 'sour', 'salt', 'heat', 'sour']);
  });

  it('runs only the entries that fit the size of the task', async () => {
    const h = tasting({ entries: { salt: { sizes: ['medium', 'large'] } } });
    const task = h.newTask('Fix typo', 'small');
    h.runner.enqueue(cook(), taste('heat'), taste('sour'), serve());

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(tasters(done)).toEqual(['heat', 'sour']);
  });

  it('runs every entry for a task without a size', async () => {
    const h = tasting({ entries: { salt: { sizes: ['medium', 'large'] } } });
    const task = h.newTask();
    h.runner.enqueue(cook(), ...tasteRound(), serve());

    const done = await h.drive(task.id);

    expect(tasters(done)).toEqual(['salt', 'heat', 'sour']);
  });

  it('keeps the entries of the round when a persona changes the size of the task', async () => {
    const h = tasting({ entries: { sour: { sizes: ['medium', 'large'] } } });
    const task = h.newTask();
    const shrink = { turns: [{ text: 'SIZE: SMALL\nVERDICT: PASS', files: { 'salt.md': 'a' } }] };
    h.runner.enqueue(cook(), shrink, taste('heat'), taste('sour'), serve());

    const done = await h.drive(task.id);

    expect(done.size?.value).toBe('small');
    expect(tasters(done)).toEqual(['salt', 'heat', 'sour']);
  });

  it('finishes the round after a crash, fails the task and runs every persona again on resume', async () => {
    const h = tasting();
    const task = h.newTask();
    h.runner.enqueue(cook(), ...tasteRound({ salt: { exitCode: 2 } }));

    const failed = await h.drive(task.id);

    expect(failed).toMatchObject({ status: 'failed', stage: 'taste', note: 'salt exited with code 2' });

    expect(failed.runs.slice(1).map(run => [run.persona, run.exitCode, run.verdict])).toEqual([
      ['salt', 2, undefined],
      ['heat', 0, 'pass'],
      ['sour', 0, 'pass'],
    ]);

    h.app.resume(task.id);
    h.runner.enqueue(...tasteRound(), serve());
    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(tasters(done)).toEqual(['salt', 'heat', 'sour', 'salt', 'heat', 'sour']);
  });

  it('names the persona fac could not run and still runs the others', async () => {
    const h = tasting();
    const task = h.newTask();

    const unplug = () => {
      throw new Error('no such CLI');
    };

    h.runner.enqueue(cook(), ...tasteRound({ heat: { during: unplug } }));

    const failed = await h.drive(task.id);

    expect(failed).toMatchObject({ status: 'failed', note: 'taste: heat: no such CLI' });
    expect(tasters(failed)).toEqual(['salt', 'heat', 'sour']);
  });

  it('keeps one run record per persona', async () => {
    const h = tasting();
    const task = h.newTask();

    h.runner.enqueue(
      cook(),
      ...tasteRound({
        salt: { tokens: { inputTokens: 1, outputTokens: 10 }, verdict: 'FAIL' },
        heat: { tokens: { inputTokens: 2, outputTokens: 20 } },
        sour: { tokens: { inputTokens: 3, outputTokens: 30 } },
      }),
      { turns: [{ text: 'crash' }], exitCode: 1 }
    );

    const failed = await h.drive(task.id);
    const runs: RunRecord[] = failed.runs.filter(run => run.stage === 'taste');

    expect(runs).toMatchObject([
      { persona: 'salt', verdict: 'fail', inputTokens: 1, outputTokens: 10 },
      { persona: 'heat', verdict: 'pass', inputTokens: 2, outputTokens: 20 },
      { persona: 'sour', verdict: 'pass', inputTokens: 3, outputTokens: 30 },
    ]);

    expect(new Set(runs.map(run => run.sessionId)).size).toBe(3);
    expect(new Set(runs.map(run => run.logPath)).size).toBe(3);

    for (const run of runs) {
      expect(run.durationMs, `${run.persona} run`).toBe(Date.parse(run.endedAt ?? '') - Date.parse(run.startedAt));
    }
  });

  it('gives vars.check only to the personas that run it', async () => {
    const h = tasting({ vars: { check: 'make check' }, personas: { salt: { runsCheck: false } } });
    const task = h.newTask();
    h.runner.enqueue(cook(), ...tasteRound(), serve());

    await h.drive(task.id);

    const commands = h.runner.runs.slice(1, 4).map(run => run.request.checkCommand);
    expect(commands).toEqual([undefined, 'make check', 'make check']);
  });
});

describe('halting a stage with several personas', () => {
  it.each([{ type: 'pause' }, { type: 'stop' }] as const)(
    'starts no further persona after a $type, and resume runs them all',
    async ({ type }) => {
      const h = tasting();
      const task = h.newTask();

      const during = () => {
        h.append(task.id, { type, at: h.at() });
      };

      h.runner.enqueue(cook(), taste('salt', { during }));

      const paused = await h.drive(task.id);

      expect(paused).toMatchObject({ status: 'paused', stage: 'taste' });
      expect(tasters(paused)).toEqual(['salt']);

      h.app.resume(task.id);
      h.runner.enqueue(...tasteRound(), serve());
      const done = await h.drive(task.id);

      expect(done.status).toBe('done');
      expect(tasters(done)).toEqual(['salt', 'salt', 'heat', 'sour']);
    }
  );

  it('starts no further persona after the driver is interrupted', async () => {
    const h = tasting();
    const task = h.newTask();
    const driver = h.driver();
    let interrupted: Promise<void> | undefined;

    const during = () => {
      interrupted = driver.interrupt();
    };

    h.runner.enqueue(cook(), ...tasteRound({ salt: { during } }));

    await driver.drive(task.id);
    await interrupted;

    expect(h.runner.runs).toHaveLength(2);
    expect(h.task(task.id)).toMatchObject({ status: 'paused', stage: 'taste', note: 'driver interrupted' });
  });
});
