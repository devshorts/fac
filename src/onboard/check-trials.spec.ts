import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Candidates, CheckTrials } from './onboarding-files.js';

import { processEnvironment } from '../env/process.environment.js';
import { LoggedShellRunner } from '../process/logged-shell-runner.js';
import { NodeProcessLauncher } from '../process/node-process-launcher.js';
import { ClockAdvancingShellRunner } from '../testing/clock-advancing-shell-runner.js';
import { SettableClockEnv } from '../testing/settable-clock-env.js';
import { type CheckTrialOutcome, CheckTrialRunner } from './check-trials.js';

const STEP_MS = 1500;

/** A temp worktree with a passing and a failing check script, and a trial runner whose clock steps per command. */
class TrialFixture {
  readonly dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fac-trials-')));
  readonly logPath = path.join(this.dir, 'task', 'runs', 'trial.jsonl');
  private readonly clock = new SettableClockEnv(new Date('2026-01-01T00:00:00.000Z'));
  private readonly runner: CheckTrialRunner;

  constructor() {
    this.write('scripts/check-pass.sh', '#!/bin/sh\necho all good\n');
    this.write('scripts/check-fail.sh', '#!/bin/sh\necho lint failed\nexit 3\n');

    const shell = new ClockAdvancingShellRunner(
      new LoggedShellRunner(
        new NodeProcessLauncher({ environment: processEnvironment(), killGraceMs: 200 }),
        this.clock
      ),
      this.clock,
      STEP_MS
    );

    this.runner = new CheckTrialRunner({ shell, env: this.clock });
  }

  dispose(): void {
    fs.rmSync(this.dir, { recursive: true, force: true });
  }

  loggedRecords(): { text: string; at?: string }[] {
    return fs
      .readFileSync(this.logPath, 'utf8')
      .trim()
      .split('\n')
      .map(line => JSON.parse(line) as { text: string; at?: string });
  }

  loggedTexts(): string[] {
    return this.loggedRecords().map(record => record.text);
  }

  run(candidates: Candidates, shouldStop: () => boolean = () => false): Promise<CheckTrialOutcome> {
    return this.runner.run(candidates, { cwd: this.dir, env: {}, logPath: this.logPath, shouldStop });
  }

  async trials(candidates: Candidates): Promise<CheckTrials> {
    const outcome = await this.run(candidates);
    if (outcome.kind !== 'done') {
      throw new Error('expected the trials to finish');
    }

    return outcome.trials;
  }

  write(relative: string, content: string): void {
    const file = path.join(this.dir, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
}

const PASS = { name: 'check-pass', command: 'sh scripts/check-pass.sh' };
const FAIL = { name: 'check-fail', command: 'sh scripts/check-fail.sh' };
const PIPED = { name: 'piped', command: 'pnpm test | tee log' };

describe('CheckTrialRunner', () => {
  let fixture: TrialFixture;

  beforeEach(() => {
    fixture = new TrialFixture();
  });

  afterEach(() => {
    fixture.dispose();
  });

  it('records a passing, a failing and an unparseable check with the clock delta as duration', async () => {
    const trials = await fixture.trials({ setup: null, checks: [PASS, FAIL, PIPED] });

    expect(trials.setup).toBeNull();

    expect(trials.checks.map(trial => [trial.name, trial.command, trial.passed, trial.durationMs])).toEqual([
      ['check-pass', PASS.command, true, STEP_MS],
      ['check-fail', FAIL.command, false, STEP_MS],
      ['piped', PIPED.command, false, 0],
    ]);

    expect(trials.checks[0]?.reason).toBe('exit code 0');
    expect(trials.checks[1]?.reason).toMatch(/^exit code 3: lint failed$/);
    expect(trials.checks[2]?.reason).toMatch(/^not run: contains "\|"/);
  });

  it('runs the setup first and records it', async () => {
    const trials = await fixture.trials({
      setup: 'touch installed',
      checks: [{ name: 'installed', command: 'test -f installed' }],
    });

    expect(trials.setup).toEqual({
      command: 'touch installed',
      passed: true,
      durationMs: STEP_MS,
      reason: 'exit code 0',
    });

    expect(trials.checks[0]).toMatchObject({ passed: true });
  });

  it('marks every check not run when the setup fails', async () => {
    const trials = await fixture.trials({ setup: 'sh scripts/check-fail.sh', checks: [PASS, FAIL] });

    expect(trials.setup).toMatchObject({ passed: false, reason: 'exit code 3: lint failed' });

    expect(trials.checks).toEqual([
      { ...PASS, passed: false, durationMs: 0, reason: 'not run: setup failed' },
      { ...FAIL, passed: false, durationMs: 0, reason: 'not run: setup failed' },
    ]);
  });

  it('stamps header and result lines with the clock', async () => {
    await fixture.trials({ setup: null, checks: [PASS, PIPED] });

    const stamped = fixture.loggedRecords().map(record => [record.text, record.at]);

    expect(stamped).toEqual([
      [`trial check-pass: ${PASS.command}`, '2026-01-01T00:00:00.000Z'],
      ['all good', '2026-01-01T00:00:00.000Z'],
      ['check-pass passed in 1.5s', '2026-01-01T00:00:01.500Z'],
      [expect.stringMatching(/^piped not run:/), '2026-01-01T00:00:01.500Z'],
    ]);
  });

  it('logs a header and a result line per command', async () => {
    await fixture.trials({ setup: 'true', checks: [PASS, FAIL, PIPED] });

    const texts = fixture.loggedTexts();

    expect(texts).toEqual([
      'trial setup: true',
      'setup passed in 1.5s',
      `trial check-pass: ${PASS.command}`,
      'all good',
      'check-pass passed in 1.5s',
      `trial check-fail: ${FAIL.command}`,
      'lint failed',
      'check-fail failed: exit code 3: lint failed',
      expect.stringMatching(/^piped not run: contains "\|"/),
    ]);
  });

  it('completes a run whose only check fails to parse, with a log folder that does not exist yet', async () => {
    const trials = await fixture.trials({ setup: null, checks: [PIPED] });

    expect(trials.checks).toHaveLength(1);
    expect(fs.existsSync(fixture.logPath)).toBe(true);
  });

  it('reports a stop', async () => {
    const outcome = await fixture.run({ setup: null, checks: [{ name: 'slow', command: 'sleep 5' }] }, () => true);

    expect(outcome).toEqual({ kind: 'stopped' });
  });
});
