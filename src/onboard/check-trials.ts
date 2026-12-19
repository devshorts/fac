import fs from 'node:fs';
import path from 'node:path';

import type { RuntimeEnv } from '../env/runtime-env.js';
import type { ShellRunner } from '../process/process-launcher.js';
import type { Candidates, CheckTrial, CheckTrials } from './onboarding-files.js';

import { parseCheckCommand } from '../config/stages/check-command.js';
import { appendShellLogLine } from '../process/shell-output-log.js';

export interface CheckTrialDeps {
  shell: ShellRunner;
  env: RuntimeEnv;
}

export interface CheckTrialRun {
  /** The task worktree. */
  cwd: string;
  env: Record<string, string>;
  /** One log for the whole run: a header line, the command's output and a result line per command. */
  logPath: string;
  shouldStop: () => boolean;
}

export type CheckTrialOutcome = { kind: 'done'; trials: CheckTrials } | { kind: 'stopped' };

type Trial = Omit<CheckTrial, 'name'>;
type TimedRun = { kind: 'ran'; trial: Trial } | { kind: 'stopped' };

const SETUP_NAME = 'setup';
const SETUP_FAILED = 'not run: setup failed';

/** Runs the scan's candidate setup, then each candidate check, and records how each went. A failing check is data. */
export class CheckTrialRunner {
  constructor(private readonly deps: CheckTrialDeps) {}

  async run(candidates: Candidates, run: CheckTrialRun): Promise<CheckTrialOutcome> {
    fs.mkdirSync(path.dirname(run.logPath), { recursive: true });

    const setup =
      candidates.setup === null ? undefined : await this.timed({ name: SETUP_NAME, command: candidates.setup }, run);

    if (setup?.kind === 'stopped') {
      return { kind: 'stopped' };
    }
    const setupTrial = setup?.trial ?? null;

    const checks: CheckTrial[] = [];

    for (const candidate of candidates.checks) {
      if (setupTrial?.passed === false) {
        checks.push(this.notRun(candidate, SETUP_FAILED, run.logPath));
        continue;
      }
      const checked = await this.check(candidate, run);
      if (checked.kind === 'stopped') {
        return { kind: 'stopped' };
      }
      checks.push({ name: candidate.name, ...checked.trial });
    }

    return { kind: 'done', trials: { setup: setupTrial, checks } };
  }

  private async check(candidate: Candidates['checks'][number], run: CheckTrialRun): Promise<TimedRun> {
    const parsed = parseCheckCommand(candidate.command);
    if (!parsed.ok) {
      return { kind: 'ran', trial: this.notRun(candidate, `not run: ${parsed.reason}`, run.logPath) };
    }

    return this.timed(candidate, run);
  }

  private notRun(candidate: Candidates['checks'][number], reason: string, logPath: string): CheckTrial {
    appendShellLogLine(logPath, { stream: 'stderr', text: `${candidate.name} ${reason}`, at: this.deps.env.now() });

    return { ...candidate, passed: false, durationMs: 0, reason };
  }

  private async timed(input: { name: string; command: string }, run: CheckTrialRun): Promise<TimedRun> {
    appendShellLogLine(run.logPath, {
      stream: 'stdout',
      text: `trial ${input.name}: ${input.command}`,
      at: this.deps.env.now(),
    });

    const startedAt = this.deps.env.now().getTime();

    const result = await this.deps.shell.run({
      command: input.command,
      cwd: run.cwd,
      env: run.env,
      logPath: run.logPath,
      shouldStop: run.shouldStop,
    });

    const durationMs = this.deps.env.now().getTime() - startedAt;
    if (result.stopped) {
      return { kind: 'stopped' };
    }

    const passed = result.exitCode === 0;
    const reason = exitReason(result.exitCode, result.tail);
    if (passed) {
      appendShellLogLine(run.logPath, {
        stream: 'stdout',
        text: `${input.name} passed in ${(durationMs / 1000).toFixed(1)}s`,
        at: this.deps.env.now(),
      });
    } else {
      appendShellLogLine(run.logPath, {
        stream: 'stderr',
        text: `${input.name} failed: ${reason}`,
        at: this.deps.env.now(),
      });
    }

    return { kind: 'ran', trial: { command: input.command, passed, durationMs, reason } };
  }
}

function exitReason(exitCode: number, tail: readonly string[]): string {
  if (exitCode === 0) {
    return 'exit code 0';
  }
  const lastLine = tail.findLast(line => line.trim() !== '')?.trim();

  return lastLine === undefined ? `exit code ${exitCode}` : `exit code ${exitCode}: ${lastLine}`;
}
