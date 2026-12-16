import fs from 'node:fs';

import type { RuntimeEnv } from '../env/runtime-env.js';
import type { GitService } from '../git/git-service.js';
import type { PullRequestLookup } from '../github/pull-request-lookup.js';
import type { FactoryPaths } from '../paths/factory-paths.js';
import type { ShellRunner, ShellRunResult } from '../process/process-launcher.js';
import type { RunKind, TaskState } from '../tasks/task-state.js';
import type { TaskStore } from '../tasks/task-store.js';
import type { PersonaRuns } from './driver-persona-runs.js';
import type { StageRun } from './driver-stage-run.js';
import type { TaskRecord } from './driver-task-record.js';
import type { StageResult } from './engine-contracts.js';

import { renderGateNote, usesPrNumber } from '../config/gate-note.js';
import {
  type ApplyOnboardingStage,
  type CleanupStage,
  type CommandStage,
  type FactoryConfig,
  isApplyOnboardingStage,
  isCleanupStage,
  isCommandStage,
  isPersonaGroupStage,
  isTrialChecksStage,
  personaEntries,
  type PersonaEntry,
  type PersonaGroupStage,
  type PersonaStage,
  type Stage,
  type TrialChecksStage,
} from '../config/schema.js';
import { RunLogReader } from '../logs/run-log-reader.js';
import { CheckTrialRunner } from '../onboard/check-trials.js';
import { OnboardingApplier } from '../onboard/onboarding-applier.js';
import { CandidatesSchema, ONBOARDING_FILES, parseOnboardingFile } from '../onboard/onboarding-files.js';
import { appendShellLogLine } from '../process/shell-output-log.js';
import { commandLogText } from '../runners/log-format.js';
import {
  describeGateProblem,
  GATE_QUESTIONS_FILE,
  gateFileFor,
  gateMarkdownFiles,
  type GateQuestions,
  markdownOnlyMessage,
  mergeGateQuestions,
  readGateQuestions,
} from '../tasks/gate-questions.js';
import { latestRound, nextRound } from '../tasks/latest-round.js';
import { buildCommandEnv } from './command-env.js';
import { JudgedPersonaRuns, type JudgedRunInput } from './driver-judged-persona-runs.js';
import { combinePersonaResults, type PersonaOutcome, type PersonaResult } from './persona-results.js';
import { parseRebaseConflict } from './rebase-conflict.js';
import { stageFitsSize, stageSkipReason } from './stage-skip.js';
import { waitsAtGate } from './transitions.js';

export interface StageExecutorDeps {
  paths: FactoryPaths;
  config: FactoryConfig;
  store: TaskStore;
  git: GitService;
  shell: ShellRunner;
  personaRuns: PersonaRuns;
  pullRequests: PullRequestLookup;
  env: RuntimeEnv;
  /** argv prefix that runs this fac; commands see it as FAC_CLI. */
  cliArgv: readonly string[];
}

interface RecordedShellRun extends ShellRunResult {
  /** Absolute path of the run log, which holds every output line. */
  logPath: string;
}

/** A persona of a round and the session it continues, if any. */
type RoundEntry = Pick<JudgedRunInput, 'entry' | 'resumeSessionId'>;

interface FinishedEntry extends PersonaResult {
  entry: PersonaEntry;
}

/** Runs one stage (or the setup command) and reports its StageResult. Never changes status itself. */
export class StageExecutor {
  private readonly judgedRuns: JudgedPersonaRuns;

  constructor(private readonly deps: StageExecutorDeps) {
    this.judgedRuns = new JudgedPersonaRuns({ ...deps, commandEnv: task => this.commandEnv(task) });
  }

  async execute(stage: Stage, run: StageRun): Promise<StageResult> {
    try {
      const skipReason = stageSkipReason({ stage, task: run.record.state });
      if (skipReason !== undefined) {
        return this.skip(stage, run.record, skipReason);
      }
      const result = await this.runStage(stage, run);

      return await this.withStageNote({ stage, task: run.record.state, result });
    } catch (error) {
      return { kind: 'error', reason: `${stage.name}: ${(error as Error).message}` };
    }
  }

  async setup(command: string, run: StageRun): Promise<StageResult> {
    const result = shellStageResult(await this.shellRun({ command, kind: 'setup' }, run));
    if (result.kind === 'fail') {
      return { kind: 'error', reason: `setup failed: ${result.reason}\n${result.failureContext}` };
    }

    return result;
  }

  /** A rejected apply fails the stage, which has no onFail, so the task blocks with the reason. */
  private applyOnboarding(stage: ApplyOnboardingStage, run: StageRun): Promise<StageResult> {
    const { record } = run;
    const { paths, store, config } = this.deps;

    return this.recordedRun({ stage: stage.name, kind: 'apply-onboarding', record }, logPath => {
      const applier = new OnboardingApplier({ paths, store, personaNames: new Set(config.personas.keys()) });
      const outcome = applier.apply(record.taskId);
      if (outcome.kind === 'rejected') {
        appendShellLogLine(logPath, 'stderr', outcome.reason);

        return { kind: 'fail', reason: outcome.reason, failureContext: outcome.reason };
      }

      for (const file of outcome.written) {
        appendShellLogLine(logPath, 'stdout', `wrote ${file}`);
      }

      return { kind: 'pass' };
    });
  }

  private cleanup(stage: CleanupStage, run: StageRun): Promise<StageResult> {
    const worktreePath = this.deps.paths.absolute(run.record.state.worktree);

    return this.recordedRun({ stage: stage.name, kind: 'cleanup', record: run.record }, () =>
      this.removeWorktree(worktreePath)
    );
  }

  /** Removes the gate files of every persona of a gated stage, also of those the coming round leaves out. */
  private clearGateFiles(stage: PersonaGroupStage | PersonaStage, taskId: string): void {
    if (stage.gate === 'auto') {
      return;
    }
    const files = personaEntries(stage).map(entry => gateFileFor(stage, entry.persona));

    for (const file of new Set([GATE_QUESTIONS_FILE, ...files])) {
      this.deps.store.removeTaskFile(taskId, file);
    }
  }

  /** A failed command whose output reports a rebase conflict yields a conflict result with that report as feedback. */
  private async command(stage: CommandStage, run: StageRun): Promise<StageResult> {
    const shell = await this.shellRun({ command: stage.run, kind: 'command' }, run);
    const result = shellStageResult(shell);
    if (result.kind !== 'fail') {
      return result;
    }

    // A report that lists many files is longer than the tail, so the conflict is read from the whole log.
    const conflict = parseRebaseConflict(shellLogLines(shell.logPath));
    if (conflict === undefined) {
      return result;
    }

    return {
      kind: 'conflict',
      reason: result.reason,
      files: conflict.files,
      failureContext: conflict.report.join('\n'),
    };
  }

  private commandEnv(task: TaskState): Record<string, string> {
    return buildCommandEnv({
      task,
      workflow: this.deps.config.workflow,
      paths: this.deps.paths,
      cliArgv: this.deps.cliArgv,
    });
  }

  private async persona(stage: PersonaStage, run: StageRun): Promise<StageResult> {
    const { record, revision } = run;
    this.clearGateFiles(stage, record.taskId);

    const session = revision === undefined ? undefined : this.deps.personaRuns.lastSession(record, stage.name);
    const { result } = await this.judgedRuns.run({ stage, entry: stage, resumeSessionId: session?.sessionId }, run);
    if (!isWaitingPass(stage, result)) {
      return result;
    }
    const read = this.readPersonaGate(stage, stage, record.taskId);

    return 'note' in read ? { ...result, gateNote: read.note } : result;
  }

  /**
   * Runs the entries of one round, one after another, and combines their results. A failure or an error does not end the
   * round; a pause, a stop or an interrupt does. The entries are picked once, since a run can change the task's size.
   */
  private async personaGroup(stage: PersonaGroupStage, run: StageRun): Promise<PersonaOutcome> {
    const { record, channel } = run;
    this.clearGateFiles(stage, record.taskId);
    const round = nextRound(record.state.runs, stage.name);
    const finished: FinishedEntry[] = [];

    for (const { entry, resumeSessionId } of this.roundEntries(stage, run)) {
      const outcome = await this.personaRunOrError({ stage, entry, round, resumeSessionId }, run);
      finished.push({ ...outcome, entry });
      if (outcome.result.kind === 'stopped' || record.halted || channel.control() !== 'continue') {
        break;
      }
    }

    return this.withMergedGate({ stage, taskId: record.taskId, finished, result: combinePersonaResults(finished) });
  }

  /** A persona fac cannot run counts as an error of that persona, so the rest of the round still runs. */
  private async personaRunOrError(input: JudgedRunInput, run: StageRun): Promise<PersonaResult> {
    try {
      return await this.judgedRuns.run(input, run);
    } catch (error) {
      const reason = `${input.stage.name}: ${input.entry.persona}: ${(error as Error).message}`;

      return { result: { kind: 'error', reason }, written: undefined };
    }
  }

  /** The questions a persona left for a gate that waits, or the note that points at its markdown when they are unusable. */
  private readPersonaGate(
    stage: PersonaGroupStage | PersonaStage,
    entry: PersonaEntry,
    taskId: string
  ): { gate: GateQuestions } | { note: string } {
    const file = gateFileFor(stage, entry.persona);
    const read = readGateQuestions(this.deps.store.readTaskFile(taskId, file), stage.name);
    if (read.kind === 'ok') {
      return { gate: read.gate };
    }

    const note = markdownOnlyMessage({
      problem: describeGateProblem(read, file),
      files: gateMarkdownFiles(this.deps.personaRuns.forStage(entry)),
    });

    return { note };
  }

  /** Records a run around an in-process action; the run exits 0 when it passes, null when stopped, else 1. */
  private async recordedRun(
    input: { stage: string; kind: RunKind; record: TaskRecord },
    body: (logPath: string) => Promise<StageResult> | StageResult
  ): Promise<StageResult> {
    const started = input.record.startRun({ stage: input.stage, kind: input.kind });
    let exitCode: number | null = 1;
    try {
      const result = await body(started.logPath);
      if (result.kind === 'pass') {
        exitCode = 0;
      }
      if (result.kind === 'stopped') {
        exitCode = null;
      }

      return result;
    } finally {
      input.record.endRun(started.runId, { exitCode });
    }
  }

  private removeWorktree(worktreePath: string): StageResult {
    if (!fs.existsSync(worktreePath)) {
      return { kind: 'pass' };
    }
    if (!this.deps.git.isClean(worktreePath)) {
      const reason = 'worktree has uncommitted changes';

      return { kind: 'fail', reason, failureContext: reason };
    }
    this.deps.git.removeWorktree({ repoRoot: this.deps.paths.repoRoot, worktreePath, force: false });

    return { kind: 'pass' };
  }

  /**
   * A reply goes to the personas of the latest round, whatever the task's size, each in its own session. Any other round,
   * and a reply when none of those personas is still in the workflow, starts the entries that fit the size afresh.
   */
  private roundEntries(stage: PersonaGroupStage, { record, revision }: StageRun): RoundEntry[] {
    const { state } = record;
    const replied = revision === undefined ? [] : latestRound(state.runs, stage.name);

    const resumed = stage.personas.flatMap(entry => {
      const last = replied.find(candidate => candidate.persona === entry.persona);

      return last === undefined ? [] : [{ entry, resumeSessionId: last.sessionId }];
    });

    return resumed.length > 0
      ? resumed
      : stage.personas.filter(entry => stageFitsSize(entry, state)).map(entry => ({ entry }));
  }

  private async runStage(stage: Stage, run: StageRun): Promise<StageResult> {
    if (isCleanupStage(stage)) {
      return await this.cleanup(stage, run);
    }
    if (isApplyOnboardingStage(stage)) {
      return await this.applyOnboarding(stage, run);
    }
    if (isTrialChecksStage(stage)) {
      return await this.trialChecks(stage, run);
    }
    if (isCommandStage(stage)) {
      return await this.command(stage, run);
    }
    if (isPersonaGroupStage(stage)) {
      return await this.personaGroup(stage, run);
    }

    return await this.persona(stage, run);
  }

  private async shellRun(input: { command: string; kind: RunKind }, run: StageRun): Promise<RecordedShellRun> {
    const { record, channel } = run;
    const task = record.state;
    const started = record.startRun({ stage: task.stage, kind: input.kind });

    const result = await this.deps.shell.run({
      command: input.command,
      cwd: this.deps.paths.absolute(task.worktree),
      env: this.commandEnv(task),
      logPath: started.logPath,
      shouldStop: () => channel.control() === 'stop',
    });

    record.endRun(started.runId, { exitCode: result.exitCode });

    return { ...result, logPath: started.logPath };
  }

  private skip(stage: Stage, record: TaskRecord, reason: string): StageResult {
    record.recordSkip({ stage: stage.name, reason });

    return { kind: 'skipped' };
  }

  /**
   * Runs the scan's candidates in the worktree and writes check-trials.json. Failing checks still pass the stage; a
   * missing or invalid candidates.json fails it, which blocks the task.
   */
  private trialChecks(stage: TrialChecksStage, run: StageRun): Promise<StageResult> {
    const { record, channel } = run;
    const { paths, store, shell, env } = this.deps;

    return this.recordedRun({ stage: stage.name, kind: 'trial-checks', record }, async logPath => {
      const name = ONBOARDING_FILES.candidates;

      const candidates = parseOnboardingFile({
        name,
        raw: store.readTaskFile(record.taskId, name),
        schema: CandidatesSchema,
      });

      if (!candidates.ok) {
        const reason = `Cannot run check trials: ${candidates.reason}.`;
        appendShellLogLine(logPath, 'stderr', reason);

        return { kind: 'fail', reason, failureContext: reason };
      }

      const task = record.state;

      const outcome = await new CheckTrialRunner({ shell, env }).run(candidates.value, {
        cwd: paths.absolute(task.worktree),
        env: this.commandEnv(task),
        logPath,
        shouldStop: () => channel.control() === 'stop',
      });

      if (outcome.kind === 'stopped') {
        return { kind: 'stopped' };
      }
      store.writeTaskFile(record.taskId, ONBOARDING_FILES.trials, `${JSON.stringify(outcome.trials, null, 2)}\n`);

      return { kind: 'pass' };
    });
  }

  /**
   * When the task will wait, merges the usable gate files of the round into gate.json. The gate note names the files of
   * each other persona, except one that said it needs no human.
   */
  private withMergedGate(input: {
    stage: PersonaGroupStage;
    taskId: string;
    finished: readonly FinishedEntry[];
    result: PersonaOutcome;
  }): PersonaOutcome {
    const { stage, taskId, finished, result } = input;
    if (!isWaitingPass(stage, result)) {
      return result;
    }
    const sets: { persona: string; gate: GateQuestions }[] = [];
    const notes: string[] = [];

    for (const { entry, result: own } of finished) {
      const read = this.readPersonaGate(stage, entry, taskId);
      if ('gate' in read) {
        sets.push({ persona: entry.persona, gate: read.gate });
      } else if (own.kind === 'pass' && own.needsHuman !== false) {
        notes.push(read.note);
      }
    }

    if (sets.length > 0) {
      const merged = mergeGateQuestions(stage.name, sets);
      this.deps.store.writeTaskFile(taskId, GATE_QUESTIONS_FILE, `${JSON.stringify(merged, null, 2)}\n`);
    }

    return notes.length === 0 ? result : { ...result, gateNote: notes.join(' ') };
  }

  /** When a passing stage will wait at its gate, renders the stage's gateNote into the result. */
  private async withStageNote(input: { stage: Stage; task: TaskState; result: StageResult }): Promise<StageResult> {
    const { stage, task, result } = input;
    if (result.kind !== 'pass' || stage.gateNote === undefined || !waitsAtGate(stage.gate, result.needsHuman)) {
      return result;
    }

    const env = this.commandEnv(task);

    const prNumber = usesPrNumber(stage.gateNote)
      ? await this.deps.pullRequests.numberFor({ branch: task.branch, cwd: this.deps.paths.repoRoot })
      : undefined;

    return { ...result, stageNote: renderGateNote(stage.gateNote, { env, prNumber }) };
  }
}

function isWaitingPass(stage: Stage, result: StageResult): result is Extract<StageResult, { kind: 'pass' }> {
  return result.kind === 'pass' && waitsAtGate(stage.gate, result.needsHuman);
}

function shellLogLines(logPath: string): string[] {
  return new RunLogReader(logPath).readFrom(0).lines.flatMap(raw => commandLogText(raw) ?? []);
}

function shellStageResult(result: ShellRunResult): StageResult {
  if (result.stopped) {
    return { kind: 'stopped' };
  }
  if (result.exitCode === 0) {
    return { kind: 'pass' };
  }

  return {
    kind: 'fail',
    reason: `command exited with code ${result.exitCode}`,
    failureContext: result.tail.join('\n'),
  };
}
