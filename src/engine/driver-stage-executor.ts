import fs from 'node:fs';

import type { RuntimeEnv } from '../env/runtime-env.js';
import type { GitService } from '../git/git-service.js';
import type { PullRequestLookup } from '../github/pull-request-lookup.js';
import type { FactoryPaths } from '../paths/factory-paths.js';
import type { ShellRunner, ShellRunResult } from '../process/process-launcher.js';
import type { RunKind, TaskState } from '../tasks/task-state.js';
import type { TaskStore } from '../tasks/task-store.js';
import type { PersonaRuns } from './driver-persona-runs.js';
import type { InboxRunChannel } from './driver-run-channel.js';
import type { TaskRecord } from './driver-task-record.js';
import type { PromptInput, StageResult } from './engine-contracts.js';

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
  type Persona,
  type PersonaEntry,
  type PersonaGroupStage,
  personaOutputs,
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
  gateMarkdownFiles,
  markdownOnlyMessage,
  readGateQuestions,
} from '../tasks/gate-questions.js';
import { buildCommandEnv } from './command-env.js';
import { combinePersonaResults, type PersonaOutcome, type PersonaResult } from './persona-results.js';
import { buildPrompt } from './prompt.js';
import { parseRebaseConflict } from './rebase-conflict.js';
import { parseSignals } from './signals.js';
import { flagsReadFrom } from './stage-lookup.js';
import { stageFitsSize, stageSkipReason } from './stage-skip.js';
import { withSizeSignal } from './task-sizing.js';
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

export interface StageRun {
  record: TaskRecord;
  channel: InboxRunChannel;
  /** Feedback from a reply at the gate: resume the stage's last session with it. */
  revision?: string;
}

interface RecordedShellRun extends ShellRunResult {
  /** Absolute path of the run log, which holds every output line. */
  logPath: string;
}

/** Task file name -> mtime in ms just before a run; undefined when the file did not exist. */
type FileTimes = ReadonlyMap<string, number | undefined>;

/** Runs one stage (or the setup command) and reports its StageResult. Never changes status itself. */
export class StageExecutor {
  constructor(private readonly deps: StageExecutorDeps) {}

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

  promptFor(stage: PromptInput['stage'], input: { record: TaskRecord; persona: Persona; feedback?: string }) {
    const { record, persona } = input;
    const task = record.state;

    return buildPrompt({
      persona,
      stage,
      task,
      taskDir: this.deps.paths.taskDir(task.id),
      worktree: this.deps.paths.absolute(task.worktree),
      readsPresent: new Map(persona.reads.map(name => [name, this.mtimeOf(task.id, name) !== undefined])),
      config: this.deps.config,
      env: this.commandEnv(task),
      feedback: input.feedback,
    });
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

  /**
   * Messages that arrived after the agent's final turn belong to the session that just ran, so they are sent there
   * before the stage result moves the task on. A pause or stop ends delivery; the driver handles it. A failed delivery
   * also ends it without changing the stage result: the messages go back to the channel for the driver's hand-over.
   */
  private async deliverLateMessages(input: {
    record: TaskRecord;
    channel: InboxRunChannel;
    stage: string;
    persona: Persona;
    sessionId: string;
  }): Promise<void> {
    const { channel } = input;

    for (;;) {
      if (channel.control() !== 'continue') {
        return;
      }
      const messages = channel.takeMessages();
      if (messages.length === 0) {
        return;
      }

      try {
        await this.deps.personaRuns.chat({ ...input, text: messages.join('\n\n') });
      } catch (error) {
        channel.returnUndelivered({ texts: messages, reason: (error as Error).message });

        return;
      }
    }
  }

  /** `## <file>`, a blank line and the content of each file that exists; undefined when none does. */
  private fileSections(taskId: string, names: readonly string[]): string | undefined {
    const sections = names.flatMap(name => {
      const content = this.deps.store.readTaskFile(taskId, name);

      return content === undefined ? [] : [`## ${name}\n\n${content}`];
    });

    return sections.length > 0 ? sections.join('\n\n') : undefined;
  }

  private finishPersonaRun(input: {
    record: TaskRecord;
    stage: Pick<Stage, 'name'>;
    persona: Persona;
    runId: string;
    before: FileTimes;
    turnTexts: readonly string[];
  }): PersonaOutcome {
    const { record, persona, before } = input;
    const signals = parseSignals(input.turnTexts, flagsReadFrom(this.deps.config.workflow, input.stage.name));
    const { verdict, needsHuman, size, flags } = signals;
    record.updateRun(input.runId, { verdict, needsHuman, size, flags });
    if (size !== undefined) {
      record.update(task => ({ ...task, size: withSizeSignal(task.size, size) }));
    }
    const lastTurn = input.turnTexts.at(-1) ?? '';
    if (persona.captureTo !== undefined) {
      if (lastTurn.trim() === '') {
        const reason = `${persona.name} returned no text for ${persona.captureTo}`;

        return { kind: 'fail', reason, failureContext: `${reason}; see the run log for what the agent did.` };
      }
      this.deps.store.writeTaskFile(record.taskId, persona.captureTo, lastTurn);
    }

    return this.judgePersona({
      record,
      persona,
      before,
      verdict: signals.verdict,
      lastTurn,
      needsHuman: signals.needsHuman,
    });
  }

  private judgePersona(input: {
    record: TaskRecord;
    persona: Persona;
    before: FileTimes;
    verdict: 'fail' | 'pass' | undefined;
    needsHuman: boolean | undefined;
    lastTurn: string;
  }): PersonaOutcome {
    const { persona, record, before } = input;
    const unwritten = persona.writes.filter(name => !this.wasWritten(record.taskId, { name, before }));
    if (unwritten.length > 0) {
      const reason = `${persona.name} did not write ${unwritten.join(', ')}`;

      return { kind: 'fail', reason, failureContext: reason };
    }
    if (persona.verdict && input.verdict !== 'pass') {
      const reason = input.verdict === 'fail' ? `${persona.name} verdict FAIL` : `${persona.name} gave no verdict`;

      return {
        kind: 'fail',
        reason,
        failureContext: this.fileSections(record.taskId, persona.writes) ?? input.lastTurn,
      };
    }

    return { kind: 'pass', needsHuman: input.needsHuman };
  }

  private mtimeOf(taskId: string, name: string): number | undefined {
    return this.deps.store.taskFileMtime(taskId, name)?.getTime();
  }

  private async persona(stage: PersonaStage, run: StageRun): Promise<StageResult> {
    const { taskId } = run.record;
    if (stage.gate !== 'auto') {
      this.deps.store.removeTaskFile(taskId, GATE_QUESTIONS_FILE);
    }

    const { result } = await this.personaRun(stage, stage, run);

    return this.withGateNote({ stage, persona: this.deps.personaRuns.forStage(stage), taskId, result });
  }

  /**
   * Runs each entry that fits the task's size, one after another, and combines their results. A failure or an error does
   * not end the round; a pause, a stop or an interrupt does. The entries are picked once, since a run can change the size.
   */
  private async personaGroup(stage: PersonaGroupStage, run: StageRun): Promise<PersonaOutcome> {
    const { record, channel } = run;
    const entries = stage.personas.filter(entry => stageFitsSize(entry, record.state));
    const results: PersonaResult[] = [];

    for (const entry of entries) {
      const finished = await this.personaRunOrError(stage, entry, run);
      results.push(finished);
      if (finished.result.kind === 'stopped' || record.halted || channel.control() !== 'continue') {
        break;
      }
    }

    return combinePersonaResults(results);
  }

  /** Runs one persona of the stage and judges it. */
  private async personaRun(
    stage: PersonaGroupStage | PersonaStage,
    entry: PersonaEntry,
    run: StageRun
  ): Promise<PersonaResult> {
    const { record } = run;
    const runs = this.deps.personaRuns;
    const persona = runs.forStage(entry);
    const resumeSessionId = run.revision === undefined ? undefined : runs.lastSession(record, stage.name)?.sessionId;
    const prompt = this.promptFor(stage, { record, persona, feedback: run.revision ?? record.state.pendingFeedback });
    const outputs = personaOutputs(persona);
    const before: FileTimes = new Map(outputs.map(name => [name, this.mtimeOf(record.taskId, name)]));

    const { runId, outcome } = await runs.run({
      record,
      channel: run.channel,
      stage: stage.name,
      persona,
      prompt,
      resumeSessionId,
    });

    if (outcome.stopped) {
      return { result: { kind: 'stopped' }, written: undefined };
    }
    if (outcome.exitCode !== 0) {
      const reason = `${persona.name} exited with code ${outcome.exitCode}`;

      return { result: { kind: 'error', reason }, written: undefined };
    }

    const result = this.finishPersonaRun({ record, stage, persona, runId, before, turnTexts: outcome.turnTexts });
    if (outcome.sessionId !== undefined) {
      await this.deliverLateMessages({
        record,
        channel: run.channel,
        stage: stage.name,
        persona,
        sessionId: outcome.sessionId,
      });
    }

    const written = outputs.filter(name => this.wasWritten(record.taskId, { name, before }));

    return { result, written: this.fileSections(record.taskId, written) };
  }

  /** A persona fac cannot run counts as an error of that persona, so the rest of the round still runs. */
  private async personaRunOrError(
    stage: PersonaGroupStage,
    entry: PersonaEntry,
    run: StageRun
  ): Promise<PersonaResult> {
    try {
      return await this.personaRun(stage, entry, run);
    } catch (error) {
      const reason = `${stage.name}: ${entry.persona}: ${(error as Error).message}`;

      return { result: { kind: 'error', reason }, written: undefined };
    }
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

  /** Compared with the file's own mtime, not the clock, so a file left by an earlier run never counts. */
  private wasWritten(taskId: string, input: { name: string; before: FileTimes }): boolean {
    const mtime = this.mtimeOf(taskId, input.name);

    return mtime !== undefined && mtime !== input.before.get(input.name);
  }

  /** When the task will wait at the gate without a usable gate.json, the gate note says the questions are only in markdown. */
  private withGateNote(input: {
    stage: PersonaStage;
    persona: Persona;
    taskId: string;
    result: StageResult;
  }): StageResult {
    const { stage, result } = input;
    if (result.kind !== 'pass' || !waitsAtGate(stage.gate, result.needsHuman)) {
      return result;
    }

    const read = readGateQuestions(this.deps.store.readTaskFile(input.taskId, GATE_QUESTIONS_FILE), stage.name);
    if (read.kind === 'ok') {
      return result;
    }

    const gateNote = markdownOnlyMessage({
      problem: describeGateProblem(read),
      files: gateMarkdownFiles(input.persona),
    });

    return { ...result, gateNote };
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
