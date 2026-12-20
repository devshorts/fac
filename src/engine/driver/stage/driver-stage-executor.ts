import fs from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

import type { RuntimeEnv } from '../../../env/runtime-env.js';
import type { TimerScheduler } from '../../../env/timer-scheduler.js';
import type { GitService } from '../../../git/git-service.js';
import type { PullRequestService } from '../../../github/pull-request-service.js';
import type { FactoryPaths } from '../../../paths/factory-paths.js';
import type { ShellRunner, ShellRunResult } from '../../../process/process-launcher.js';
import type { RunKind, TaskState } from '../../../tasks/task-state.js';
import type { TaskStore } from '../../../tasks/task-store.js';
import type { StageResult } from '../../engine-contracts.js';
import type { TaskRecord } from '../driver-task-record.js';
import type { PersonaRuns } from '../personas/driver-persona-runs.js';
import type { StageRequest, StageRun } from './driver-stage-run.js';

import {
  type ApplyOnboardingStage,
  beforeGateOf,
  type CleanupStage,
  type CommandStage,
  enforcesPathRules,
  type FactoryConfig,
  isApplyOnboardingStage,
  isCleanupStage,
  isCommandStage,
  isHookStage,
  isPersonaGroupStage,
  isPersonaStage,
  isTrialChecksStage,
  type PersonaEntry,
  type PersonaGroupStage,
  type PersonaStage,
  sizeCapOf,
  type Stage,
  type TrialChecksStage,
} from '../../../config/schema.js';
import { unreviewedScopeError } from '../../../config/scopes/scope-file.js';
import { renderGateNote, usesPrNumber } from '../../../config/stages/gate-note.js';
import { RunLogReader } from '../../../logs/run-log-reader.js';
import { CheckTrialRunner } from '../../../onboard/check-trials.js';
import { OnboardingApplier } from '../../../onboard/onboarding-applier.js';
import { CandidatesSchema, ONBOARDING_FILES, parseOnboardingFile } from '../../../onboard/onboarding-files.js';
import { appendShellLogLine } from '../../../process/shell-output-log.js';
import { commandLogText } from '../../../runners/log-format.js';
import { latestRound, nextRound } from '../../../tasks/latest-round.js';
import { COLD_SESSION_NOTE } from '../../../tasks/new-session-note.js';
import { runAgentLabel } from '../../../tasks/run-agent.js';
import { SPLIT_FILE, splitGateNote } from '../../../tasks/split-proposal.js';
import { joinTexts } from '../../join-texts.js';
import { parseBlockedReason } from '../../signals/blocked-report.js';
import { readSplitProposal } from '../../tasks/split/split-proposal-reader.js';
import { deliverHeldFeedback } from '../../transitions/held-feedback.js';
import { isWaitingPass, type PassGate, passGateOf } from '../../transitions/transitions.js';
import { stageFitsSize, stageSkipReason } from '../../workflow/stage-skip.js';
import { parseRebaseConflict } from '../branches/rebase-conflict.js';
import { NoChangeCheck } from '../checks/no-change-check.js';
import { PathRuleCheck } from '../checks/path-rule-check.js';
import { sizeCapNote } from '../checks/size-cap.js';
import { needScopeChecks, NO_SCOPES, TaskScopes, type TouchedScopes } from '../checks/task-scopes.js';
import { DriverLog } from '../driver-log.js';
import { JudgedPersonaRuns, type JudgedRunInput } from '../personas/driver-judged-persona-runs.js';
import { RunChannelFan } from '../personas/driver-run-channel-fan.js';
import { combinePersonaResults, type PersonaOutcome, type PersonaResult } from '../personas/persona-results.js';
import { buildCommandEnv } from './command-env.js';
import { HookSteps } from './driver-hook-steps.js';
import { StageGateFiles } from './driver-stage-gate-files.js';
import { isSessionWarm } from './stage-session.js';
import { StageTurn } from './stage-turn.js';
import { turnWaitNote, withoutTurnWait } from './turn-wait-note.js';

const MS_PER_MINUTE = 60_000;

export interface StageExecutorDeps {
  paths: FactoryPaths;
  config: FactoryConfig;
  store: TaskStore;
  git: GitService;
  shell: ShellRunner;
  personaRuns: PersonaRuns;
  pullRequests: Pick<PullRequestService, 'find' | 'numberFor'>;
  env: RuntimeEnv;
  /** Paces the wait for a turn at an exclusive stage. */
  timers: TimerScheduler;
  /** argv prefix that runs this fac; commands see it as FAC_CLI. */
  cliArgv: readonly string[];
}

interface RecordedShellRun extends ShellRunResult {
  /** Absolute path of the run log, which holds every output line. */
  logPath: string;
}

/** A persona of a round, the scope it reviews, if any, and the session it continues, if any. */
type RoundEntry = Pick<JudgedRunInput, 'entry' | 'note' | 'resumeSessionId' | 'scope'>;

interface FinishedEntry extends PersonaResult {
  entry: PersonaEntry;
}

/** Runs one stage (or the setup command) and reports its StageResult. Never changes status itself. */
export class StageExecutor {
  private readonly gateFiles: StageGateFiles;

  private readonly hookSteps: HookSteps;

  private readonly judgedRuns: JudgedPersonaRuns;

  private readonly noChangeCheck: NoChangeCheck;

  private readonly pathRules: PathRuleCheck;

  private readonly scopes: TaskScopes;

  private readonly turns: StageTurn;

  constructor(private readonly deps: StageExecutorDeps) {
    this.gateFiles = new StageGateFiles(deps);

    this.judgedRuns = new JudgedPersonaRuns({
      ...deps,
      commandEnv: (task, hasScopes) => this.commandEnv(task, hasScopes),
    });

    this.hookSteps = new HookSteps({
      judgedRuns: this.judgedRuns,
      runCommand: (command, run) => this.hookCommand(command, run),
      log: new DriverLog(deps),
    });

    this.noChangeCheck = new NoChangeCheck({ ...deps, baseBranch: deps.config.workflow.baseBranch });
    this.pathRules = new PathRuleCheck({ ...deps, workflow: deps.config.workflow });
    this.scopes = new TaskScopes({ ...deps, workflow: deps.config.workflow, personas: deps.config.personas });
    this.turns = new StageTurn(deps);
  }

  async execute(stage: Stage, request: StageRequest): Promise<StageResult> {
    try {
      const task = request.record.state;
      // A replied stage was already chosen to run and must reach its gate again, even if its own run changed the size.
      const skipReason = task.repliedStage === stage.name ? undefined : stageSkipReason({ stage, task });
      if (skipReason !== undefined) {
        return this.skip(stage, request.record, skipReason);
      }
      const unapproved = enforcesPathRules(stage) ? await this.pathRules.unapproved(task) : {};
      if (Object.keys(unapproved).length > 0) {
        return { kind: 'path-hold', contents: unapproved };
      }
      if (isPersonaStage(stage) || isPersonaGroupStage(stage)) {
        request.record.update(deliverHeldFeedback);
      }

      const run: StageRun = { ...request, touched: await this.refreshScopes(stage, request.record) };
      const confirmed = await this.confirmNoChanges(run.record.state, await this.runStage(stage, run));
      const capped = this.withSizeCap({ stage, taskId: run.record.taskId, result: confirmed });
      const result = await this.withBeforeGate({ stage, result: capped }, run);

      return await this.withStageNote({ stage, result }, run);
    } catch (error) {
      return { kind: 'error', reason: `${stage.name}: ${(error as Error).message}` };
    }
  }

  async setup(command: string, run: Pick<StageRun, 'channel' | 'record'>): Promise<StageResult> {
    const shell = await this.shellRun({ command, kind: 'setup' }, { ...run, touched: NO_SCOPES });
    const result = shellStageResult(shell);
    if (result.kind === 'fail') {
      return (
        blockedResult(shell) ?? { kind: 'error', reason: `setup failed: ${result.reason}\n${result.failureContext}` }
      );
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
        appendShellLogLine(logPath, { stream: 'stderr', text: outcome.reason, at: this.deps.env.now() });

        return { kind: 'fail', reason: outcome.reason, failureContext: outcome.reason };
      }

      for (const file of outcome.written) {
        appendShellLogLine(logPath, { stream: 'stdout', text: `wrote ${file}`, at: this.deps.env.now() });
      }

      return { kind: 'pass' };
    });
  }

  private cleanup(stage: CleanupStage, { record }: StageRun): Promise<StageResult> {
    const task = record.state;

    return this.recordedRun({ stage: stage.name, kind: 'cleanup', record }, () =>
      task.noChanges === undefined
        ? this.removeWorktree(this.deps.paths.absolute(task.worktree))
        : this.removeWorktreeAndBranch(task)
    );
  }

  /**
   * A failed command whose output has a BLOCKED: line yields a blocked result; one that reports a rebase conflict, a
   * conflict result with that report as feedback.
   */
  private async command(stage: CommandStage, run: StageRun): Promise<StageResult> {
    const shell = await this.shellRun({ command: stage.run, kind: 'command' }, run);
    const result = shellStageResult(shell);
    if (result.kind !== 'fail') {
      return result;
    }

    const blocked = blockedResult(shell);
    if (blocked !== undefined) {
      return blocked;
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

  private commandEnv(task: TaskState, hasScopes: boolean): Record<string, string> {
    return buildCommandEnv({
      task,
      workflow: this.deps.config.workflow,
      paths: this.deps.paths,
      cliArgv: this.deps.cliArgv,
      hasScopes,
    });
  }

  /** Waits until no other task runs the stage. A pause, a stop or an interrupt ends the wait, and no run is recorded. */
  private async commandInTurn(stage: CommandStage, run: StageRun): Promise<StageResult> {
    const { record, channel } = run;

    const turn = await this.turns.take(
      { stage: stage.name, taskId: record.taskId },
      {
        giveUp: () => record.halted || channel.control() !== 'continue',
        onWait: holder => {
          record.update(task => withWaitLine(task, turnWaitNote({ holder })));
        },
      }
    );

    if (turn === undefined) {
      return { kind: 'stopped' };
    }
    try {
      // A driver killed while it waited leaves its wait line in the saved note.
      record.update(task => withWaitLine(task, undefined));

      return await this.command(stage, run);
    } finally {
      turn.release();
    }
  }

  /** Blocks a task that holds work instead of ending it, because its cleanup would delete that work. */
  private async confirmNoChanges(task: TaskState, result: StageResult): Promise<StageResult> {
    if (result.kind !== 'no-changes') {
      return result;
    }
    const problem = await this.noChangeCheck.problem(task, 'resume the task to try again');
    if (problem === undefined) {
      return result;
    }
    const reason = `${result.persona} reported NO_CHANGES, but ${problem}`;

    return { kind: 'blocked', reason, failureContext: reason, note: reason };
  }

  /** A failed command whose output has a BLOCKED: line yields a blocked result. */
  private async hookCommand(command: string, run: StageRun): Promise<PersonaOutcome> {
    const shell = await this.shellRun({ command, kind: 'command' }, run);
    const result = shellStageResult(shell);

    return result.kind === 'fail' ? (blockedResult(shell) ?? result) : result;
  }

  private passGate(task: TaskState): PassGate {
    return passGateOf(task, this.deps.config.workflow);
  }

  private async persona(stage: PersonaStage, run: StageRun): Promise<StageResult> {
    const result = await this.personaRun(stage, run);

    return stage.proposesSplit === true && result.kind === 'pass'
      ? this.withProposedSplit(stage, run, result)
      : this.gateFiles.withPersonaGate({
          stage,
          taskId: run.record.taskId,
          result,
          passGate: this.passGate(run.record.state),
        });
  }

  /**
   * Starts every entry of one round at once, waits for all of them and combines their results in list order. No result
   * ends the runs of the others; a pause, a stop or an interrupt reaches them all. The entries are picked once, since a
   * run can change the task's size.
   */
  private async personaGroup(stage: PersonaGroupStage, run: StageRun): Promise<PersonaOutcome> {
    const { record, channel } = run;
    this.gateFiles.clear(stage, record.taskId);
    const round = nextRound(record.state.runs, stage.name);

    const finished = await RunChannelFan.runAll(
      channel,
      this.roundEntries(stage, run),
      async ({ entry, resumeSessionId, note, scope }, branch): Promise<FinishedEntry> => {
        const outcome = await this.personaRunOrError(
          { stage, entry, round, resumeSessionId, note, scope },
          { ...run, channel: branch }
        );

        return { ...outcome, entry };
      }
    );

    const result = combinePersonaResults(finished);

    return this.gateFiles.withMergedGate({
      stage,
      taskId: record.taskId,
      finished,
      result,
      passGate: this.passGate(record.state),
    });
  }

  /** One run of the stage's persona, after the files an earlier run left for the gate are gone. */
  private async personaRun(stage: PersonaStage, run: StageRun): Promise<PersonaOutcome> {
    const { record, revising } = run;
    this.gateFiles.clear(stage, record.taskId);
    if (stage.proposesSplit === true) {
      this.deps.store.removeTaskFile(record.taskId, SPLIT_FILE);
    }

    const session = revising ? this.deps.personaRuns.lastSession(record, stage.name) : undefined;
    const warm = session !== undefined && isSessionWarm(session.endedAt, this.deps.env.now());
    const resumeSessionId = warm ? session.sessionId : undefined;
    const note = session !== undefined && !warm ? COLD_SESSION_NOTE : undefined;
    const { result } = await this.judgedRuns.run({ stage, entry: stage, resumeSessionId, note }, run);

    return result;
  }

  /** A persona fac cannot run counts as an error of that persona, so the results of the others still count. */
  private async personaRunOrError(input: JudgedRunInput, run: StageRun): Promise<PersonaResult> {
    try {
      return await this.judgedRuns.run(input, run);
    } catch (error) {
      const agent = runAgentLabel({ persona: input.entry.persona, scope: input.scope });
      const reason = `${input.stage.name}: ${agent}: ${(error as Error).message}`;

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

  /** Works out the scopes the task touches now and keeps their folders in its state. */
  private async refreshScopes(stage: Stage, record: TaskRecord): Promise<TouchedScopes> {
    const runsWork = isPersonaStage(stage) || isPersonaGroupStage(stage) || isCommandStage(stage) || isHookStage(stage);
    if (!runsWork || record.state.kind !== 'change') {
      return NO_SCOPES;
    }

    const touched = await this.scopes.touchedBy(record.state);
    const unreviewed = unreviewedScopeError(this.deps.config.workflow, touched.scopes);
    if (unreviewed !== undefined) {
      throw unreviewed;
    }

    const folders = touched.scopes.map(scope => scope.folder);
    if (!isDeepStrictEqual(folders, record.state.scopes ?? [])) {
      record.update(task => withScopes(task, folders));
    }

    return touched;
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

  /** Looks for commits again, because a person may have made one since the task began to end. */
  private removeWorktreeAndBranch(task: TaskState): StageResult {
    const { git, paths } = this.deps;
    const { repoRoot } = paths;
    const reason = this.noChangeCheck.commitProblem(task);
    if (reason !== undefined) {
      return { kind: 'fail', reason, failureContext: reason };
    }

    const removed = this.removeWorktree(paths.absolute(task.worktree));
    if (removed.kind !== 'pass') {
      return removed;
    }

    git.pruneWorktrees(repoRoot);
    if (git.branchExists(repoRoot, task.branch)) {
      // Without force git refuses a branch that local main is behind, though origin has every commit of it.
      git.deleteBranch({ repoRoot, branch: task.branch, force: true });
    }

    return { kind: 'pass' };
  }

  /**
   * After a reply, the personas of the latest round run until the stage reaches its gate again, whatever the task's size;
   * only the run that delivers the reply resumes their sessions. Any other round, and a reply when none of those personas
   * is still in the workflow, starts the entries that fit the size afresh, then a run of each entry with perScope for
   * each touched scope with review notes.
   */
  private roundEntries(stage: PersonaGroupStage, { record, revising, touched }: StageRun): RoundEntry[] {
    const { state } = record;
    const now = this.deps.env.now();
    const replied = state.repliedStage === stage.name ? latestRound(state.runs, stage.name) : [];

    const repliedEntries = stage.personas.flatMap(entry => {
      const last = replied.findLast(candidate => candidate.persona === entry.persona);
      if (last === undefined) {
        return [];
      }
      const hasSession = revising && last.sessionId !== undefined;
      const warm = hasSession && isSessionWarm(last.endedAt, now);

      return [
        {
          entry,
          resumeSessionId: warm ? last.sessionId : undefined,
          note: hasSession && !warm ? COLD_SESSION_NOTE : undefined,
        },
      ];
    });

    if (repliedEntries.length > 0) {
      return repliedEntries;
    }

    const picked = stage.personas.filter(entry => stageFitsSize(entry, state));
    const reviewed = touched.scopes.filter(scope => scope.review !== undefined);
    const scoped = picked.filter(entry => entry.perScope !== undefined);

    return [
      ...picked.map(entry => ({ entry })),
      ...scoped.flatMap(entry => reviewed.map(scope => ({ entry, scope: scope.folder }))),
    ];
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
      return stage.exclusive ? await this.commandInTurn(stage, run) : await this.command(stage, run);
    }
    if (isHookStage(stage)) {
      return (
        (await this.hookSteps.run(stage, run)) ??
        this.skip(stage, run.record, 'no touched scope has steps at this hook')
      );
    }
    if (isPersonaGroupStage(stage)) {
      return await this.personaGroup(stage, run);
    }

    return await this.persona(stage, run);
  }

  /** maxMinutes: how long the command may run; absent = no limit. */
  private async shellRun(
    input: { command: string; kind: RunKind; maxMinutes?: number },
    run: Pick<StageRun, 'channel' | 'record' | 'touched'>
  ): Promise<RecordedShellRun> {
    const { record, channel, touched } = run;
    const deadline = this.deps.env.now().getTime() + (input.maxMinutes ?? Infinity) * MS_PER_MINUTE;
    const task = record.state;
    const started = record.startRun({ stage: task.stage, kind: input.kind });

    const result = await this.deps.shell.run({
      command: input.command,
      cwd: this.deps.paths.absolute(task.worktree),
      env: this.commandEnv(task, needScopeChecks(touched)),
      logPath: started.logPath,
      shouldStop: () => channel.control() === 'stop' || this.deps.env.now().getTime() >= deadline,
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
        appendShellLogLine(logPath, { stream: 'stderr', text: reason, at: this.deps.env.now() });

        return { kind: 'fail', reason, failureContext: reason };
      }

      const task = record.state;

      const outcome = await new CheckTrialRunner({ shell, env }).run(candidates.value, {
        cwd: paths.absolute(task.worktree),
        env: this.commandEnv(task, false),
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
   * Runs the stage's beforeGate command when the task will wait. A failure or a timeout keeps the gate and adds its
   * reason to the gate note; only a person's stop ends the stage.
   */
  private async withBeforeGate(input: { stage: Stage; result: StageResult }, run: StageRun): Promise<StageResult> {
    const { stage, result } = input;
    const beforeGate = beforeGateOf(stage);
    if (beforeGate === undefined || !isWaitingPass(stage, result, this.passGate(run.record.state))) {
      return result;
    }

    const { maxMinutes } = beforeGate;
    const shell = await this.shellRun({ command: beforeGate.run, kind: 'before-gate', maxMinutes }, run);
    if (shell.stopped && run.channel.control() === 'stop') {
      return { kind: 'stopped' };
    }
    if (!shell.stopped && shell.exitCode === 0) {
      return result;
    }

    const reason = beforeGateProblem(shell, maxMinutes);
    const gateNote = [result.gateNote, reason].filter(part => part !== undefined).join(' ');

    return { ...result, gateNote, beforeGateFailed: true };
  }

  /**
   * A valid split makes the task wait at its gate whatever the persona signalled. An invalid one goes back to the
   * persona's session once; the stage fails when it is still invalid, so no person is asked to accept it.
   */
  private async withProposedSplit(stage: PersonaStage, run: StageRun, passed: PersonaOutcome): Promise<StageResult> {
    const { record, channel } = run;
    const { store } = this.deps;
    const { taskId } = record;

    let result = passed;
    let read = readSplitProposal(store, taskId);
    if (read.kind === 'invalid' && !record.halted && channel.control() === 'continue') {
      result = await this.personaRun(stage, {
        ...run,
        revising: true,
        feedback: joinTexts([run.revising ? record.state.pendingFeedback : undefined, read.reason]),
      });

      read = readSplitProposal(store, taskId);
    }

    if (result.kind === 'pass' && read.kind === 'invalid') {
      return { kind: 'fail', reason: read.reason, failureContext: read.reason };
    }

    const gated = this.gateFiles.withPersonaGate({ stage, taskId, result, passGate: this.passGate(record.state) });
    if (gated.kind !== 'pass' || read.kind !== 'ok') {
      return gated;
    }
    const notes = [gated.gateNote, splitGateNote(taskId, read.split)].filter(note => note !== undefined);

    return { ...gated, needsHuman: true, gateNote: notes.join(' '), gateHeldByFac: true };
  }

  /** A pass whose planned size is over the stage's cap waits at the gate, also when the persona needs no human. */
  private withSizeCap(input: { stage: Stage; taskId: string; result: StageResult }): StageResult {
    const { stage, taskId, result } = input;
    const cap = sizeCapOf(stage);
    if (cap === undefined || result.kind !== 'pass') {
      return result;
    }

    const note = sizeCapNote({ cap, readFile: name => this.deps.store.readTaskFile(taskId, name) });
    if (note === undefined) {
      return result;
    }
    const gateNote = [note, result.gateNote].filter(part => part !== undefined).join(' ');

    return { ...result, needsHuman: true, gateNote, gateHeldByFac: true };
  }

  /** When a passing stage will wait at its gate, renders the stage's gateNote into the result. */
  private async withStageNote(input: { stage: Stage; result: StageResult }, run: StageRun): Promise<StageResult> {
    const { stage, result } = input;
    const task = run.record.state;
    if (stage.gateNote === undefined || !isWaitingPass(stage, result, this.passGate(task))) {
      return result;
    }

    const env = this.commandEnv(task, needScopeChecks(run.touched));

    const prNumber = usesPrNumber(stage.gateNote)
      ? await this.deps.pullRequests.numberFor({ branch: task.branch, cwd: this.deps.paths.repoRoot })
      : undefined;

    return { ...result, stageNote: renderGateNote(stage.gateNote, { env, prNumber }) };
  }
}

function withScopes({ scopes: _before, ...task }: TaskState, folders: string[]): TaskState {
  return folders.length === 0 ? task : { ...task, scopes: folders };
}

/** The task with `line` as its only turn-wait line, last in the note; without one when undefined. */
function withWaitLine(task: TaskState, line: string | undefined): TaskState {
  const { note, ...rest } = task;
  const lines = [withoutTurnWait(note), line].filter(part => part !== undefined);

  return lines.length === 0 ? rest : { ...rest, note: lines.join('\n') };
}

function shellLogLines(logPath: string): string[] {
  return new RunLogReader(logPath).readFrom(0).lines.flatMap(raw => commandLogText(raw) ?? []);
}

/** Undefined unless the run log of the failed command has a BLOCKED: line. */
function blockedResult(shell: RecordedShellRun): Extract<StageResult, { kind: 'blocked' }> | undefined {
  const reason = parseBlockedReason(shellLogLines(shell.logPath));

  return reason === undefined ? undefined : { kind: 'blocked', reason, failureContext: shell.tail.join('\n') };
}

function beforeGateProblem(shell: ShellRunResult, maxMinutes: number): string {
  if (shell.stopped) {
    return `the beforeGate command stopped after ${maxMinutes} minutes`;
  }
  const lastLine = shell.tail.findLast(line => line.trim() !== '')?.trim();

  return lastLine ?? `the beforeGate command exited with code ${shell.exitCode}`;
}

function shellStageResult(result: ShellRunResult): Extract<StageResult, { kind: 'fail' | 'pass' | 'stopped' }> {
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
