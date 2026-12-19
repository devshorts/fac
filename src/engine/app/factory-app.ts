import fs from 'node:fs';

import type { FactoryConfig, Persona } from '../../config/schema.js';
import type { ChangeSet } from '../../git/change-set.js';
import type { WorktreeChanges } from '../../git/git-service.js';
import type { PullRequestService } from '../../github/pull-request-service.js';
import type { ChatLogParser, ToolCallParser } from '../../runners/runner.js';
import type { SplitProposal } from '../../tasks/split-proposal.js';
import type {
  AnswerResult,
  BaseBranchFailure,
  CancelInput,
  CancelPreview,
  CancelReport,
  DeleteReport,
  DoneInput,
  DriveOptions,
  DriveOutcome,
  FactoryAppApi,
  ForceRunOptions,
  NewTaskInput,
  NewTaskResult,
  PauseInput,
  PersonaChat,
  PersonaChatOptions,
  QueuedPart,
  QueuedTaskView,
  RenameReport,
  ResumeOptions,
  ResumeTarget,
  SayTarget,
  ScopeCheckPlan,
  SplitReport,
  StartOutcome,
  TaskView,
} from '../engine-contracts.js';

import { FactoryConfigError, loadFactoryConfig } from '../../config/loader.js';
import { onOneLine } from '../../config/parsing/one-line.js';
import { requireBriefPersona } from '../../config/personas/brief-persona.js';
import { loopTarget } from '../../config/schema.js';
import { scopeStepConfigIssues, scopeStepRules } from '../../config/scopes/scope-file.js';
import { pollUntil } from '../../env/poll-until.js';
import { type RuntimeEnv, systemEnv } from '../../env/runtime-env.js';
import { systemTimerScheduler } from '../../env/timer-scheduler.js';
import { ChangedFilesReader } from '../../git/changed-files-reader.js';
import { CliGitService } from '../../git/cli-git-service.js';
import { type BranchChecks, GhBranchChecks } from '../../github/branch-checks.js';
import { GhPullRequestService } from '../../github/gh-pull-request-service.js';
import { buildPrBody } from '../../github/pr-body.js';
import { ONBOARDER_PERSONA } from '../../onboard/onboarding-files.js';
import { type OnboardingReview, OnboardingReviewReader } from '../../onboard/onboarding-review.js';
import { FactoryPaths } from '../../paths/factory-paths.js';
import { LoggedShellRunner } from '../../process/logged-shell-runner.js';
import { NodeProcessLauncher } from '../../process/node-process-launcher.js';
import { stageHoldSubject } from '../../queue/stage-holds.js';
import { type QueueMove, requireKnownTask, tasksById, waitsFor } from '../../queue/task-queue.js';
import { formatCommandLogLine } from '../../runners/log-format.js';
import { createRunners } from '../../runners/runner-registry.js';
import { latestAgentSession } from '../../tasks/agent-session.js';
import { hasEventsForDriver, hearsBriefMessages } from '../../tasks/brief-chat.js';
import { buildDecisionLog, type DecisionEntry, newestFirst } from '../../tasks/decision-log.js';
import { isDoneLongerThan } from '../../tasks/done-task-age.js';
import { FileTaskStore } from '../../tasks/file-task-store.js';
import {
  describeGateProblem,
  describeMarkdownFiles,
  GATE_QUESTIONS_FILE,
  type GateAnswers,
  type GateQuestions,
  type GateQuestionsRead,
  hasUnpublishedBoards,
  readGateQuestions,
  stageMarkdownFiles,
} from '../../tasks/gate-questions.js';
import { formatGateReply, resolveGateAnswers } from '../../tasks/gate-reply.js';
import { readPrBodySources } from '../../tasks/pr-body-sources.js';
import {
  parseArtifactUrl,
  readTaskArtifact,
  TASK_ARTIFACT_FILE,
  type TaskArtifact,
} from '../../tasks/task-artifact.js';
import {
  type AnsweredQuestion,
  ENDABLE_STATUSES,
  type GateSource,
  type Hold,
  holdOf,
  type InboxEvent,
  isQueued,
  RESUMABLE_STATUSES,
  type RunRecord,
  type TaskState,
  type TaskStatus,
  TaskStatusSchema,
  TERMINAL_STATUSES,
} from '../../tasks/task-state.js';
import { deriveTaskTitle, requireTaskTitle } from '../../tasks/task-title.js';
import { NoChangeCheck } from '../driver/checks/no-change-check.js';
import { comparedBranch, taskDiffBases } from '../driver/checks/task-diff-bases.js';
import { scopeFolders, TaskScopes } from '../driver/checks/task-scopes.js';
import { DetachedDriverStarter, type DriverStarter } from '../driver/detached-driver-starter.js';
import { DriverLog } from '../driver/driver-log.js';
import { type DriverDeps, installDriverSignalHandlers, TaskDriver } from '../driver/driver.js';
import { buildCommandEnv } from '../driver/stage/command-env.js';
import { hearsStageMessages } from '../driver/stage/stage-session.js';
import { errorMessage, FactoryError } from '../errors.js';
import { openDependencyProblem, removeDependencyCommandLine } from '../tasks/queue/dependency-wait.js';
import { TaskPartQueuer } from '../tasks/queue/task-part-queuer.js';
import { TaskQueueService } from '../tasks/queue/task-queue-service.js';
import { TaskSplitter } from '../tasks/split/task-splitter.js';
import { TaskCanceller } from '../tasks/task-canceller.js';
import { TaskCreator } from '../tasks/task-creator.js';
import { TaskRenamer } from '../tasks/task-renamer.js';
import { briefChatView } from '../tasks/view/brief-chat-view.js';
import { type TaskEntry, TaskEntryCache } from '../tasks/view/task-entry-cache.js';
import { TaskLinkIndex, type TaskLinks, taskNeedsYou } from '../tasks/view/task-links.js';
import { resumeFromProblem } from '../workflow/resume-stage.js';
import { declaredGateNote, findStage } from '../workflow/stage-lookup.js';
import { configForTask } from '../workflow/task-workflow.js';
import { BoardPublisher, type BoardPublishOutcome } from './board-publisher.js';
import { brainstormCommandLine, endBrainstormCommandLine } from './brainstorm-command-line.js';
import { BriefUpdater } from './brief-updater.js';
import { RunnerPersonaChat } from './persona-chat.js';
import { StackLinker, type StackLinkReport } from './stack-linker.js';

export interface FactoryAppDeps extends DriverDeps {
  driverStarter: DriverStarter;
  pullRequests: PullRequestService;
  branchChecks: BranchChecks;
}

export interface FactoryAppOpenDeps {
  /** argv prefix that runs this CLI, e.g. [process.execPath, cliPath]; `drive <id>` is appended. */
  cliArgv: readonly string[];
  /** The environment git, drivers, commands and agents run in. */
  environment: NodeJS.ProcessEnv;
  env?: RuntimeEnv;
}

/** ms between looks at a held task; each look reads every task. */
const HELD_TASK_POLL_MS = 10_000;
const NEW_TASK_EXAMPLE = 'fac new Fix login timeout';

const DELETABLE: readonly TaskStatus[] = [...TERMINAL_STATUSES];
const UNFINISHED: readonly TaskStatus[] = TaskStatusSchema.options.filter(status => !TERMINAL_STATUSES.has(status));
/** Every status short of the end but brainstorming, which its own command ends. */
const FORCE_RUNNABLE: readonly TaskStatus[] = UNFINISHED.filter(status => status !== 'brainstorming');
const STEERABLE: readonly TaskStatus[] = ['ready', 'running', 'awaiting_tasks'];

/** An onboard task in one of these blocks a new one: it can still reach its gate or is waiting there. */
const ACTIVE_ONBOARDING: ReadonlySet<TaskStatus> = new Set([
  'ready',
  'running',
  'awaiting_gate',
  'awaiting_tasks',
  'brainstorming',
  'paused',
]);

const ONBOARD_TITLE = 'Onboard fac to this repo';

const ONBOARD_BRIEF =
  'Read this repo and draft what fac needs to work in it: context docs, notes for the shipped personas, and the ' +
  'setup, check and deploy values for factory.yaml. Nothing in .factory/ changes until the human approves.';

/** The facade the CLI, TUI and skill use. Mutations go through the inbox; a driver applies them. */
export class FactoryApp implements FactoryAppApi {
  readonly config: FactoryConfig;
  readonly paths: FactoryAppDeps['paths'];
  private readonly canceller: TaskCanceller;
  private readonly creator: TaskCreator;
  private readonly entries: TaskEntryCache;
  private readonly noChangeCheck: NoChangeCheck;
  private readonly renamer: TaskRenamer;
  private readonly splitter: TaskSplitter;
  private readonly taskQueue: TaskQueueService;

  constructor(private readonly deps: FactoryAppDeps) {
    this.paths = deps.paths;
    this.config = deps.config;

    this.taskQueue = new TaskQueueService({
      store: deps.store,
      maxParallel: deps.config.workflow.maxParallel,
      env: deps.env,
      driverStarter: deps.driverStarter,
      viewsAmong: tasks => this.viewsAmong(tasks),
      workflowOf: task => configForTask(this.config, task).workflow,
    });

    this.canceller = new TaskCanceller({ ...deps, queue: this.taskQueue });
    this.creator = new TaskCreator(deps);
    this.splitter = new TaskSplitter({ ...deps, queue: this.taskQueue, creator: this.creator });

    this.renamer = new TaskRenamer({
      ...deps,
      ensureDriver: id => {
        this.startDriverFor(id);
      },
    });

    this.entries = new TaskEntryCache(deps.store, task => this.entry(task));
    this.noChangeCheck = new NoChangeCheck({ ...deps, baseBranch: deps.config.workflow.baseBranch });
  }

  static open(cwd: string, deps: FactoryAppOpenDeps): FactoryApp {
    const env = deps.env ?? systemEnv;
    const git = new CliGitService(deps.environment);
    const paths = new FactoryPaths(FactoryApp.repoRootOf(git, cwd));
    const config = loadFactoryConfig(paths);
    const rules = scopeStepRules(config);

    const stepIssues = scopeStepConfigIssues({
      checkout: paths.repoRoot,
      folders: scopeFolders(git, paths.repoRoot),
      rules,
    });

    if (stepIssues.length > 0) {
      throw new FactoryConfigError(stepIssues, 'Invalid scope steps');
    }
    const launcher = new NodeProcessLauncher({ environment: deps.environment });

    return new FactoryApp({
      paths,
      config,
      env,
      git,
      launcher,
      store: new FileTaskStore(paths, env),
      shell: new LoggedShellRunner(launcher),
      runners: createRunners({ launcher, env, pathEnv: deps.environment.PATH, ollamaUrl: config.workflow.ollamaUrl }),
      pullRequests: new GhPullRequestService({ launcher, git }),
      branchChecks: new GhBranchChecks({ launcher }),
      cliArgv: deps.cliArgv,
      driverStarter: new DetachedDriverStarter(paths, { driverArgv: deps.cliArgv, environment: deps.environment }),
      timers: systemTimerScheduler,
    });
  }

  private static repoRootOf(git: CliGitService, cwd: string): string {
    try {
      return git.mainRepoRoot(cwd);
    } catch {
      throw new FactoryError(`${cwd} is not inside a git repository; run fac from your repo`);
    }
  }

  addDependency(taskId: string, dependencyId: string): string[] {
    this.taskQueue.addDependency(taskId, dependencyId);

    return this.startQueued();
  }

  allDecisions(): DecisionEntry[] {
    return newestFirst(this.deps.store.list().map(task => this.decisionsOf(task)));
  }

  answer(taskId: string, answers: GateAnswers, source: GateSource): AnswerResult {
    const gate = this.currentGate(this.requireStatus(taskId, ['awaiting_gate'], 'answer'));
    const answered = resolveGateAnswers(gate, answers);
    const text = formatGateReply({ answered, notes: answers.notes });

    return this.appendGateReply(taskId, { text, source, answers: answered });
  }

  approve(taskId: string, source: GateSource): StartOutcome {
    const task = this.requireStatus(taskId, ['awaiting_gate'], 'approve');
    this.requireNotWaiting(task);

    return this.sendInTurn(taskId, { type: 'approve', stage: task.stage, at: this.nowIso(), source });
  }

  async baseBranchFailure(): Promise<BaseBranchFailure | undefined> {
    const branch = this.config.workflow.baseBranch;
    const failure = await this.deps.branchChecks.latestFailure({ branch, cwd: this.paths.repoRoot });
    if (failure === undefined) {
      return undefined;
    }

    const { run, newest } = failure;
    const task = this.deps.store.list().find(candidate => newest.headBranches.includes(candidate.branch));

    return {
      branch,
      run,
      lastMerged:
        task === undefined
          ? { kind: 'commit', commit: newest.commit }
          : { kind: 'task', taskId: task.id, title: task.title },
    };
  }

  cancel(taskId: string, input: CancelInput): Promise<CancelReport> {
    return this.canceller.cancel(taskId, input);
  }

  async changeSet(taskId: string): Promise<ChangeSet> {
    const task = this.load(taskId);

    return new ChangedFilesReader(this.deps.git).read({
      worktree: this.worktreeOf(task),
      repoRoot: this.paths.repoRoot,
      branch: task.branch,
      baseRef: task.baseRef,
      baseBranch: comparedBranch(task, this.config.workflow.baseBranch),
    });
  }

  chatParser(run: RunRecord): ChatLogParser | undefined {
    return run.runner === undefined ? undefined : this.deps.runners[run.runner].chatParser();
  }

  clean(taskId: string, options: { force: boolean }): void {
    const task = this.load(taskId);
    this.requireNoDriver(taskId);
    if (this.deps.store.isBriefUpdateRunning(taskId)) {
      throw new FactoryError(`An agent is updating the brief of ${taskId}; wait for it to finish.`);
    }
    const worktreePath = this.paths.absolute(task.worktree);
    if (!fs.existsSync(worktreePath)) {
      throw new FactoryError(`${taskId} has no worktree at ${task.worktree}; nothing to clean`);
    }
    if (!options.force && !this.deps.git.isClean(worktreePath)) {
      throw new FactoryError(
        `${task.worktree} has uncommitted changes; commit them or run \`fac clean ${taskId} --force\``
      );
    }
    this.deps.git.removeWorktree({ repoRoot: this.paths.repoRoot, worktreePath, force: options.force });
  }

  decisionLog(taskId: string): DecisionEntry[] {
    return this.decisionsOf(this.load(taskId));
  }

  deleteTask(taskId: string): DeleteReport {
    const task = this.requireDeletable(taskId);
    const keptBranch = this.deps.git.branchExists(this.paths.repoRoot, task.branch) ? task.branch : undefined;

    // The folder goes first, so that a dependency on this task added in between fails as unknown.
    fs.rmSync(this.paths.taskDir(taskId), { recursive: true, force: true });
    this.taskQueue.dropDependencies([taskId], 'open');
    this.startQueued();

    return { keptBranch };
  }

  async done(taskId: string, input: DoneInput): Promise<void> {
    const reason = onOneLine(input.reason.trim());
    if (reason === '') {
      throw new FactoryError(`Give a reason, e.g. fac done ${taskId} --reason "works as designed"`);
    }
    const task = this.requireEndable(taskId);
    const problem = await this.noChangeCheck.problem(task, 'run the same command again to retry');
    if (problem !== undefined) {
      throw new FactoryError(problem);
    }

    this.send(taskId, { type: 'done', at: this.nowIso(), source: input.source, reason });
  }

  async drive(taskId: string, options: DriveOptions & { driver?: TaskDriver } = {}): Promise<DriveOutcome> {
    const { driver = this.driverFor(taskId), mode } = options;
    const uninstall = installDriverSignalHandlers(driver);
    let rested: TaskState;
    try {
      rested = await driver.drive(taskId, mode);
    } finally {
      uninstall();
    }

    if (driver.wasInterrupted()) {
      return { task: rested };
    }
    this.pruneAfterRest(taskId);

    return this.startQueuedAfterRest(rested);
  }

  /** The driver that drive() uses: one for the task's workflow. */
  driverFor(taskId: string): TaskDriver {
    const onBranchPublished = (): void => {
      this.startQueuedDuring(taskId);
    };

    return TaskDriver.forTask({ ...this.deps, onBranchPublished }, this.load(taskId));
  }

  ensureDriver(taskId: string): void {
    if (!this.deps.store.isDriverAlive(taskId)) {
      this.deps.driverStarter.start(taskId, 'at-once');
    }
  }

  forceRun(taskId: string, options: ForceRunOptions = {}): void {
    const task = this.requireStatus(taskId, FORCE_RUNNABLE, 'force-run');
    if (this.deps.store.isDriverAlive(taskId)) {
      throw new FactoryError(`${taskId} is already running.`);
    }
    const waitsForSlot = this.taskQueue.waitsForSlot(task);
    if (task.status === 'awaiting_gate' && !waitsForSlot) {
      throw new FactoryError(
        `${taskId} waits at the "${task.stage}" gate for you; run \`fac approve ${taskId}\` or \`fac reply ${taskId}\` first.`
      );
    }
    this.requireNoDependencyProblem(task, options.ignoreDependencies ?? false);
    this.requireNoStageHold(task);

    if (RESUMABLE_STATUSES.has(task.status) && !waitsForSlot) {
      this.deps.store.appendInbox(taskId, { type: 'resume', at: this.nowIso() });
    }
    this.ensureDriver(taskId);
  }

  formatLogLine(run: RunRecord, raw: string): string | undefined {
    if (run.runner === undefined) {
      return formatCommandLogLine(raw);
    }

    return this.deps.runners[run.runner].formatLogLine(raw);
  }

  gateQuestions(taskId: string): GateQuestions {
    return this.currentGate(this.requireStatus(taskId, ['awaiting_gate'], 'show questions for'));
  }

  getTask(taskId: string): TaskView {
    const task = this.load(taskId);
    const tasks = this.entries.list().map(entry => entry.task);

    return this.viewsAmong(tasks)(task);
  }

  inboxEvents(taskId: string): InboxEvent[] {
    return this.deps.store.readInbox(taskId, 0).events;
  }

  linkStack(taskId: string): Promise<StackLinkReport> {
    const { store, pullRequests } = this.deps;
    const { repoRoot } = this.paths;

    return new StackLinker({ store, pullRequests, repoRoot, baseBranch: this.config.workflow.baseBranch }).link(taskId);
  }

  listTasks(): TaskView[] {
    const entries = this.entries.list();
    const viewOf = this.entryViewsAmong(entries.map(entry => entry.task));

    return entries.map(entry => viewOf(entry));
  }

  moveQueued(taskId: string, move: QueueMove): string[] {
    this.taskQueue.move(taskId, move);

    return this.startQueued();
  }

  newTask(input: NewTaskInput): NewTaskResult {
    const title =
      input.title === undefined
        ? deriveTaskTitle(input.brief, NEW_TASK_EXAMPLE)
        : requireTaskTitle(input.title, NEW_TASK_EXAMPLE);

    if (input.parent !== undefined) {
      requireKnownTask(tasksById(this.deps.store.list()), input.parent);
    }
    const dependsOn = [...new Set(input.after)];
    this.taskQueue.requireDependencies(dependsOn);

    const queueRank = this.taskQueue.reserveBottomRank();
    const id = this.deps.store.allocateId();

    const task = this.creator.create({
      id,
      title,
      brief: input.brief,
      kind: 'change',
      size: input.size,
      queueRank,
      dependsOn,
      hold: input.hold,
      brainstorm: input.brainstorm,
      parent: input.parent,
      partFile: input.partFile,
      ticket: input.ticket,
    });

    return { task, started: this.startQueued().includes(id) };
  }

  onboardingReview(taskId: string, options: { color: boolean }): OnboardingReview | undefined {
    if (this.load(taskId).kind !== 'onboard') {
      return undefined;
    }
    const { paths, store, git } = this.deps;

    return new OnboardingReviewReader({ paths, store, git, personaNames: new Set(this.config.personas.keys()) }).read(
      taskId,
      options
    );
  }

  openPersonaChat(persona: Persona, options: PersonaChatOptions): PersonaChat {
    const { runners, config } = this.deps;

    return new RunnerPersonaChat({ runners, claudeFullMode: config.workflow.claudeFullMode }, persona, options);
  }

  pause(taskId: string, input: PauseInput): void {
    this.requireSteerable(taskId, 'pause');
    this.send(taskId, { type: 'pause', at: this.nowIso(), ...holdOf(input.source, input.reason) });
  }

  prBody(taskId: string): string {
    const task = this.load(taskId);
    const taskFolder = this.paths.relativeTaskDir(task.id);
    const sources = readPrBodySources(this.deps.store, { taskId: task.id, taskFolder });

    return buildPrBody({ taskId: task.id, taskFolder, ...sources });
  }

  previewCancel(taskId: string): Promise<CancelPreview> {
    return this.canceller.preview(taskId);
  }

  proposedSplit(taskId: string): SplitProposal {
    return this.splitter.proposedSplit(taskId);
  }

  pruneDoneTasks(): string[] {
    const days = this.config.workflow.pruneAfterDays;
    if (days === undefined) {
      return [];
    }

    const limit = { days, now: this.deps.env.now() };

    const pruned = this.deps.store
      .list()
      .filter(task => isDoneLongerThan(task, limit))
      .map(task => task.id)
      .filter(id => this.tryRemoveFolder(id));

    if (pruned.length > 0) {
      this.taskQueue.dropDependencies(pruned, 'open');
    }

    return pruned;
  }

  async publishBoards(taskId: string): Promise<BoardPublishOutcome> {
    const task = this.load(taskId);
    if (this.readCurrentGate(task)?.artifact === undefined) {
      return { kind: 'noBoards' };
    }
    const { launcher } = this.deps;
    const uninstall = installDriverSignalHandlers({ interrupt: () => launcher.killAll() });
    try {
      return await new BoardPublisher({ launcher }).publish({
        taskDir: this.paths.taskDir(taskId),
        record: url => this.recordArtifact(taskId, url),
      });
    } finally {
      uninstall();
    }
  }

  queue(): QueuedTaskView[] {
    return this.taskQueue.queue();
  }

  queueParts(taskId: string, files: readonly string[]): QueuedPart[] {
    return new TaskPartQueuer({ store: this.deps.store, app: this, queue: this.taskQueue }).queue(taskId, files);
  }

  recordArtifact(taskId: string, url: string): string | undefined {
    const published = parseArtifactUrl(url);
    const task = this.load(taskId);
    const artifact: TaskArtifact = { url: published, recordedAt: this.nowIso() };
    this.deps.store.writeTaskFile(taskId, TASK_ARTIFACT_FILE, JSON.stringify(artifact, null, 2));

    return this.markGatePublished(task, published);
  }

  removeDependency(taskId: string, dependencyId: string): string[] {
    this.taskQueue.removeDependency(taskId, dependencyId);

    return this.startQueued();
  }

  rename(taskId: string, title: string): Promise<RenameReport> {
    return this.renamer.rename(taskId, title);
  }

  reply(taskId: string, text: string, source: GateSource): StartOutcome {
    return this.appendGateReply(taskId, { text, source, answers: [] }).outcome;
  }

  resume(taskId: string, options: ResumeOptions = {}): StartOutcome {
    const text = options.text === undefined ? undefined : this.requireText(options.text, 'say');
    if (options.from !== undefined) {
      return this.resumeFrom(taskId, options.from, text);
    }
    // The driver ignores a resume of a task that is ready, running or waiting, and would lose its text.
    const startable = text === undefined ? (['ready', 'running', 'awaiting_tasks'] as const) : [];
    const task = this.requireStatus(taskId, [...startable, ...RESUMABLE_STATUSES], 'resume');
    if (text !== undefined) {
      this.requireNotWaiting(task);
    }
    if (RESUMABLE_STATUSES.has(task.status)) {
      return this.resumeInTurn(task, text);
    }
    if (task.status !== 'awaiting_tasks' && this.deps.store.isDriverAlive(taskId)) {
      throw new FactoryError(`${taskId} is already running.`);
    }
    this.requireNoDependencyProblem(task, false);
    this.requireNoStageHold(task);

    if (isQueued(task)) {
      return this.releaseInTurn(task);
    }

    return task.status === 'awaiting_tasks' ? this.startInTurn(taskId) : this.resumeInTurn(task);
  }

  resumeTarget(taskId: string): ResumeTarget | undefined {
    const task = this.load(taskId);
    const session = latestAgentSession(task);
    if (session === undefined) {
      return undefined;
    }

    const worktree = this.paths.absolute(task.worktree);

    return {
      argv: this.deps.runners[session.runner].interactiveArgv(session.id, session.name, session.model),
      cwd: fs.existsSync(worktree) ? worktree : this.paths.repoRoot,
      sessionName: session.name,
    };
  }

  say(taskId: string, text: string): SayTarget {
    const body = this.requireText(text, 'say');
    const task = this.load(taskId);
    if (task.status === 'cancelled' || task.status === 'split') {
      throw new FactoryError(`Nothing would hear this: ${taskId} is ${task.status}.`);
    }
    if (hearsBriefMessages(task)) {
      this.sendToBriefAgent(taskId, body);

      return 'brief';
    }
    if (!hearsStageMessages(task, this.deps.store.isDriverAlive(taskId))) {
      if (task.status === 'brainstorming') {
        throw new FactoryError(
          `Nothing would hear this: ${taskId} is brainstorming and no agent has a session at stage ${task.stage}. ` +
            `Go on with \`${endBrainstormCommandLine(taskId)}\`.`
        );
      }
      throw new FactoryError(
        `Nothing would hear this: ${taskId} is ${task.status} with no running driver and no agent session at stage ` +
          `${task.stage}. Use \`fac reply ${taskId}\` at a gate, or \`fac resume ${taskId}\` first.`
      );
    }
    this.send(taskId, { type: 'message', text: body, at: this.nowIso() });

    return 'stage';
  }

  async scopeChecks(taskId: string, cwd: string): Promise<ScopeCheckPlan> {
    const { git, paths, cliArgv } = this.deps;
    const { workflow } = this.config;
    const task = this.load(taskId);
    const checkout = git.checkoutRoot(cwd);
    const stepRules = scopeStepRules(this.config);
    const { scopes, skipped } = await new TaskScopes({ ...this.deps, workflow, stepRules }).touchedBy(task, checkout);

    return {
      checkout,
      env: { ...buildCommandEnv({ task, workflow, paths, cliArgv }), FAC_WORKTREE: checkout },
      checks: scopes.flatMap(scope => scope.checks.map(command => ({ scope: scope.folder, command }))),
      skipped,
    };
  }

  setBrainstorm(taskId: string, on: boolean): void {
    const task = this.requireStatus(taskId, UNFINISHED, on ? 'brainstorm' : 'end the brainstorm of');
    // A live driver may have yet to read the event that turned the mode on.
    if (!on && task.brainstorm === undefined && !this.deps.store.isDriverAlive(taskId)) {
      throw new FactoryError(
        `${taskId} is not in brainstorm mode. Turn it on with \`${brainstormCommandLine(taskId)}\`.`
      );
    }
    if (isQueued(task) && this.taskQueue.setBrainstorm(taskId, on)) {
      return;
    }

    this.deps.store.appendInbox(taskId, { type: 'brainstorm', on, at: this.nowIso() });
    if (!isQueued(this.load(taskId))) {
      this.startDriverFor(taskId);
    }
  }

  setHold(taskId: string, hold: Hold | undefined): string[] {
    this.taskQueue.setHold(taskId, hold);

    return this.startQueued();
  }

  split(taskId: string, source: GateSource): SplitReport {
    return this.splitter.split(taskId, source);
  }

  startOnboarding(input: { hold?: Hold }): NewTaskResult {
    if (!this.config.personas.has(ONBOARDER_PERSONA)) {
      throw new FactoryError(
        `No ${ONBOARDER_PERSONA} persona in .factory/personas/. Run \`fac init\` to add the shipped personas.`
      );
    }
    this.requireNoActiveOnboarding();
    this.requireHeadCommit();

    const queueRank = this.taskQueue.reserveBottomRank();
    const id = this.deps.store.allocateId();

    const task = this.creator.create({
      id,
      title: ONBOARD_TITLE,
      brief: ONBOARD_BRIEF,
      kind: 'onboard',
      size: undefined,
      queueRank,
      dependsOn: [],
      hold: input.hold,
    });

    return { task, started: this.startQueued().includes(id) };
  }

  startQueued(): string[] {
    return this.taskQueue.startEligible();
  }

  async startWhenReleased(taskId: string): Promise<void> {
    if (!this.taskQueue.isRestingAtHold(taskId)) {
      return;
    }

    // Every look applies the start policy, so a held task whose own watcher died still starts and releases the ones
    // behind it. It reads the hold first: one that ends after that read gets another look, which starts the task.
    await pollUntil(this.deps, {
      until: () => {
        const held = this.taskQueue.isHeldAtStage(taskId);
        this.startQueued();

        return !held;
      },
      everyMs: HELD_TASK_POLL_MS,
      timeoutMs: Number.POSITIVE_INFINITY,
    });
  }

  stop(taskId: string): void {
    this.requireSteerable(taskId, 'stop');
    this.send(taskId, { type: 'stop', at: this.nowIso() });
  }

  toolCallParser(run: RunRecord): ToolCallParser | undefined {
    return run.runner === undefined ? undefined : this.deps.runners[run.runner].toolCallParser();
  }

  async updateBrief(taskId: string): Promise<void> {
    const updater = new BriefUpdater(this.deps);
    const uninstall = installDriverSignalHandlers(updater);
    try {
      await updater.update(taskId);
    } finally {
      uninstall();
    }

    // A driver started now could take the lock that the canceller waits for; the canceller starts the queue itself.
    if (!updater.wasInterrupted() && !this.hasUnreadCancel(taskId)) {
      this.startDriverForUnheardMessage(taskId);
      this.startQueued();
    }
  }

  async worktreeChanges(taskId: string): Promise<WorktreeChanges | undefined> {
    const task = this.load(taskId);
    const worktree = this.worktreeOf(task);

    return worktree === undefined
      ? undefined
      : this.deps.git.worktreeChanges(worktree, taskDiffBases(task, this.config.workflow.baseBranch));
  }

  worktreeHead(taskId: string): string | undefined {
    const worktree = this.worktreeOf(this.load(taskId));

    return worktree === undefined ? undefined : this.deps.git.revParse(worktree, 'HEAD');
  }

  private appendGateReply(
    taskId: string,
    reply: { text: string; source: GateSource; answers: AnsweredQuestion[] }
  ): AnswerResult {
    const body = this.requireText(reply.text, 'reply');
    const task = this.requireStatus(taskId, ['awaiting_gate'], 'reply to');
    this.requireReplyTarget(task);
    this.requireNotWaiting(task);
    const settles = reply.answers.length > 0;

    const outcome = this.sendInTurn(taskId, {
      type: 'reply',
      stage: task.stage,
      text: body,
      at: this.nowIso(),
      source: reply.source,
      ...(settles ? { answers: reply.answers } : {}),
    });

    return { outcome, settles };
  }

  private currentGate(task: TaskState): GateQuestions {
    const read = this.readStageGate(task);
    if (read.kind === 'ok') {
      return read.gate;
    }

    const config = configForTask(this.config, task);
    const files = describeMarkdownFiles(stageMarkdownFiles(config, task.stage));
    const note = declaredGateNote(config.workflow, task);
    throw new FactoryError(
      `${task.id} has no structured questions for "${task.stage}": ${describeGateProblem(read)}. Read ${files} in ` +
        `${this.paths.relativeTaskDir(task.id)}/, then run \`fac approve ${task.id}\` or \`fac reply ${task.id} "<answer>"\`.` +
        (note === undefined ? '' : ` ${note}`)
    );
  }

  private decisionsOf(task: TaskState): DecisionEntry[] {
    return buildDecisionLog(task.id, this.inboxEvents(task.id));
  }

  private entry(task: TaskState): TaskEntry {
    const gate = this.readCurrentGate(task);
    const briefChat = briefChatView(this.deps.store, task);

    return {
      task,
      lastRun: task.runs.at(-1),
      gate: findStage(configForTask(this.config, task).workflow, task.stage)?.gate,
      artifactUrl: readTaskArtifact(this.deps.store.readTaskFile(task.id, TASK_ARTIFACT_FILE))?.url,
      boardsUnpublished: gate !== undefined && hasUnpublishedBoards(gate),
      gateQuestionCount: task.status === 'awaiting_gate' ? gate?.questions.length : undefined,
      waitsForSlot: this.taskQueue.waitsForSlot(task),
      ...(briefChat === undefined ? {} : { briefChat }),
    };
  }

  /** The only place that builds a TaskLinkIndex. */
  private entryViewsAmong(tasks: readonly TaskState[]): (entry: TaskEntry) => TaskView {
    const holds = this.taskQueue.stageHoldsAmong(tasks);
    const links = new TaskLinkIndex(tasks, task => holds.holdOf(task));

    return entry => this.withLiveness(entry, links.of(entry.task));
  }

  private hasUnreadCancel(taskId: string): boolean {
    const { inboxCursor } = this.load(taskId);

    return this.deps.store.readInbox(taskId, inboxCursor).events.some(event => event.type === 'cancel');
  }

  private load(taskId: string): TaskState {
    return this.deps.store.load(taskId);
  }

  /** Sets artifact.published in the current stage's gate.json; the stage when it wrote, else undefined. */
  private markGatePublished(task: TaskState, url: string): string | undefined {
    const gate = this.readCurrentGate(task);
    if (gate?.artifact === undefined) {
      return undefined;
    }

    const updated: GateQuestions = { ...gate, artifact: { ...gate.artifact, published: url } };
    this.deps.store.writeTaskFile(task.id, GATE_QUESTIONS_FILE, JSON.stringify(updated, null, 2));

    return task.stage;
  }

  private nowIso(): string {
    return this.deps.env.now().toISOString();
  }

  /** Prunes after a drive, which a failed prune must not fail. */
  private pruneAfterRest(taskId: string): void {
    const outcome = this.pruneOutcome();

    // A drive that changes nothing leaves an old done task old, so the prune can remove the driven task and its log.
    if (outcome !== undefined && fs.existsSync(this.paths.taskDir(taskId))) {
      new DriverLog(this.deps).write(taskId, outcome);
    }
  }

  /** Prunes and returns the line that says what went or why it failed; undefined when no task went. */
  private pruneOutcome(): string | undefined {
    try {
      const pruned = this.pruneDoneTasks();

      return pruned.length === 0 ? undefined : `pruned ${pruned.join(', ')}`;
    } catch (error) {
      return `could not prune done tasks: ${errorMessage(error)}`;
    }
  }

  private readCurrentGate(task: TaskState): GateQuestions | undefined {
    const read = this.readStageGate(task);

    return read.kind === 'ok' ? read.gate : undefined;
  }

  private readStageGate(task: TaskState): GateQuestionsRead {
    return readGateQuestions(this.deps.store.readTaskFile(task.id, GATE_QUESTIONS_FILE), task.stage);
  }

  /** Releases the hold of a queued task, which keeps its place. */
  private releaseInTurn({ id, hold }: TaskState): StartOutcome {
    if (hold !== undefined) {
      this.taskQueue.setHold(id, undefined);
    }

    return this.startInTurn(id);
  }

  /** The checks of deleteTask. */
  private requireDeletable(taskId: string): TaskState {
    const task = this.requireStatus(taskId, DELETABLE, 'delete');
    if (this.deps.store.isDriverAlive(taskId)) {
      throw new FactoryError(`${taskId} has a running driver; wait for it to exit.`);
    }
    this.requireWorktreeGone(task);
    this.requireNoStartedWaiters(task);

    return task;
  }

  private requireEndable(taskId: string): TaskState {
    const task = this.load(taskId);
    this.requireNoDriver(taskId);
    if (STEERABLE.includes(task.status)) {
      throw new FactoryError(
        `Cannot end ${taskId}: it is ${task.status}; run \`fac pause ${taskId}\` or \`fac stop ${taskId}\` first`
      );
    }
    if (!ENDABLE_STATUSES.includes(task.status)) {
      throw new FactoryError(`Cannot end ${taskId}: it is ${task.status}.`);
    }
    this.requireNotWaiting(task);

    return task;
  }

  private requireHeadCommit(): void {
    try {
      this.deps.git.revParse(this.paths.repoRoot, 'HEAD');
    } catch {
      throw new FactoryError('This repo has no commits. Commit once, then start onboarding.');
    }
  }

  private requireNoActiveOnboarding(): void {
    const active = this.deps.store.list().find(task => task.kind === 'onboard' && ACTIVE_ONBOARDING.has(task.status));
    if (active !== undefined) {
      throw new FactoryError(
        `${active.id} is already onboarding this repo (${active.status}). Continue that task instead.`
      );
    }
  }

  private requireNoDependencyProblem(task: TaskState, ignoreDependencies: boolean): void {
    const openDependencies = waitsFor(task, tasksById(this.deps.store.list()));
    const problem = openDependencyProblem({ task, openDependencies, ignoreDependencies });
    if (problem !== undefined) {
      throw new FactoryError(problem);
    }
  }

  private requireNoDriver(taskId: string): void {
    if (this.deps.store.isDriverAlive(taskId)) {
      throw new FactoryError(
        `${taskId} has a running driver; run \`fac pause ${taskId}\` or \`fac stop ${taskId}\` first`
      );
    }
  }

  private requireNoStageHold(task: TaskState): void {
    if (task.status !== 'awaiting_tasks') {
      return;
    }
    const hold = this.taskQueue.stageHoldsAmong(this.deps.store.list()).holdOf(task);
    if (hold !== undefined) {
      throw new FactoryError(`${task.id} waits for ${stageHoldSubject(hold, task.stage)}; it goes on by itself.`);
    }
  }

  /** Deleting drops the dependency, which would release a started task before the user decides that it goes on. */
  private requireNoStartedWaiters(task: TaskState): void {
    if (task.status !== 'cancelled') {
      return;
    }
    const [waiterId] = this.taskQueue.startedWaiters(task.id);
    if (waiterId !== undefined) {
      throw new FactoryError(
        `${waiterId} still waits for ${task.id}; run \`${removeDependencyCommandLine(waiterId, task.id)}\` first.`
      );
    }
  }

  /** The driver applies the event the task waits with, and then ignores a second one and its text. */
  private requireNotWaiting(task: TaskState): void {
    if (this.taskQueue.waitsForSlot(task)) {
      throw new FactoryError(
        `${task.id} was already answered or resumed and waits for a free slot; it goes on by itself. ` +
          `Run \`fac force-run ${task.id}\` to start it now.`
      );
    }
  }

  /** A path hold comes before its stage has run, so a reply there needs an earlier stage to act on it. */
  private requireReplyTarget(task: TaskState): void {
    const stage = findStage(configForTask(this.config, task).workflow, task.stage);
    if (task.pathHold === undefined || (stage !== undefined && loopTarget(stage) !== undefined)) {
      return;
    }

    throw new FactoryError(
      `Cannot reply to ${task.id}: path rules hold it before "${task.stage}", and "${task.stage}" has no onFail stage to ` +
        `send your text to. Run \`fac approve ${task.id}\` or \`fac cancel ${task.id}\`.`
    );
  }

  private requireStatus(taskId: string, allowed: readonly TaskStatus[], verb: string): TaskState {
    const task = this.load(taskId);
    if (!allowed.includes(task.status)) {
      throw new FactoryError(
        `Cannot ${verb} ${taskId}: it is ${task.status} (allowed when ${allowed.join(' or ')}). See \`fac status ${taskId}\`.`
      );
    }

    return task;
  }

  /** pause/stop act on a driver: one that runs the task, or one that chats on a resting task. */
  private requireSteerable(taskId: string, verb: string): void {
    if (this.deps.store.isDriverAlive(taskId)) {
      this.load(taskId);

      return;
    }
    this.requireStatus(taskId, STEERABLE, verb);
  }

  private requireText(text: string, verb: string): string {
    const body = text.trim();
    if (body === '') {
      throw new FactoryError(`Nothing to ${verb}: give a message, e.g. fac ${verb} T-001 "use the v2 API"`);
    }

    return body;
  }

  /** Deleting the folder frees the id, and the next task to take it could not add its worktree over this one. */
  private requireWorktreeGone(task: TaskState): void {
    if (!fs.existsSync(this.paths.absolute(task.worktree))) {
      return;
    }
    const command = task.status === 'cancelled' ? 'cancel' : 'clean';
    throw new FactoryError(
      `Cannot delete ${task.id}: its worktree ${task.worktree} still exists; run \`fac ${command} ${task.id}\` first.`
    );
  }

  private resumeFrom(taskId: string, from: string, text: string | undefined): StartOutcome {
    const task = this.requireStatus(taskId, [...RESUMABLE_STATUSES], 'resume');
    if (this.deps.store.isDriverAlive(taskId)) {
      throw new FactoryError(
        `${taskId} has a running driver; wait for it to rest or run \`fac stop ${taskId}\` first.`
      );
    }
    this.requireNotWaiting(task);
    const problem = resumeFromProblem({ workflow: configForTask(this.config, task).workflow, task, from });
    if (problem !== undefined) {
      throw new FactoryError(problem);
    }

    return this.sendInTurn(taskId, { type: 'resume', from, text, at: this.nowIso() });
  }

  /** Marks the task as waiting for a slot, unless it waits already. */
  private resumeInTurn(task: TaskState, text?: string): StartOutcome {
    return this.taskQueue.waitsForSlot(task)
      ? this.startInTurn(task.id)
      : this.sendInTurn(task.id, { type: 'resume', text, at: this.nowIso() });
  }

  private send(taskId: string, event: InboxEvent): void {
    this.deps.store.appendInbox(taskId, event);
    this.startDriverFor(taskId);
  }

  /** Sends an event that lets a resting task go on, once a slot is free. */
  private sendInTurn(taskId: string, event: InboxEvent): StartOutcome {
    this.deps.store.appendInbox(taskId, event);

    return this.startInTurn(taskId);
  }

  /** A running update looks for new messages again after it releases its lock, so it needs no second process. */
  private sendToBriefAgent(taskId: string, text: string): void {
    requireBriefPersona(this.config);
    this.deps.store.appendInbox(taskId, { type: 'message', text, at: this.nowIso() });
    if (!this.deps.store.isBriefUpdateRunning(taskId)) {
      this.deps.driverStarter.startBriefUpdate(taskId);
    }
  }

  /** Starts a driver that reads the task's events. One that waits for a slot starts only in its turn. */
  private startDriverFor(taskId: string): void {
    if (this.taskQueue.waitsForSlot(this.load(taskId))) {
      this.startQueued();
    } else {
      this.ensureDriver(taskId);
    }
  }

  /**
   * The message's update was still waiting when the task left the queue, so no driver was started for it. While the
   * task is queued, every event but a message has had its driver started when it was sent.
   */
  private startDriverForUnheardMessage(taskId: string): void {
    const task = this.load(taskId);
    const unread = this.deps.store.readInbox(taskId, task.inboxCursor).events;
    if (!isQueued(task) && hasEventsForDriver(task, unread)) {
      this.startDriverFor(taskId);
    }
  }

  private startInTurn(taskId: string): StartOutcome {
    return this.startQueued().includes(taskId) || this.deps.store.isDriverAlive(taskId) ? 'started' : 'waits';
  }

  private startQueuedAfterRest(rested: TaskState): DriveOutcome {
    try {
      this.startQueued();

      return { task: rested };
    } catch (error) {
      return { task: rested, startFailure: error instanceof Error ? error.message : String(error) };
    }
  }

  /** Starts queued tasks while the task's driver goes on, which a failed start must not stop. */
  private startQueuedDuring(taskId: string): void {
    try {
      this.startQueued();
    } catch (error) {
      new DriverLog(this.deps).write(taskId, `could not start queued tasks: ${errorMessage(error)}`);
    }
  }

  /** Removes the folder of a task that deleteTask would accept; false when it would refuse or the removal fails. */
  private tryRemoveFolder(taskId: string): boolean {
    try {
      this.requireDeletable(taskId);
      fs.rmSync(this.paths.taskDir(taskId), { recursive: true, force: true });

      return true;
    } catch {
      return false;
    }
  }

  private viewsAmong(tasks: readonly TaskState[]): (task: TaskState) => TaskView {
    const viewOf = this.entryViewsAmong(tasks);

    return task => viewOf(this.entry(task));
  }

  /** Checks the driver and the brief update on every call: either can die without changing a file. */
  private withLiveness(entry: TaskEntry, links: TaskLinks): TaskView {
    const { id, status } = entry.task;
    const driver = this.deps.store.liveDriver(id);
    const driverAlive = driver !== undefined;
    const waitsForSlot = entry.waitsForSlot && !driverAlive;
    const stale = status === 'running' && !driverAlive && !waitsForSlot;

    const view = {
      ...entry,
      ...links,
      driverAlive,
      canTalk: hearsStageMessages(entry.task, driverAlive),
      ...(driver?.startedAt === undefined ? {} : { driverStartedAt: driver.startedAt }),
      stale,
      waitsForSlot,
      needsYou: taskNeedsYou({ ...links, status, stale, waitsForSlot }),
    };

    return entry.briefChat !== undefined && this.deps.store.isBriefUpdateRunning(id)
      ? { ...view, briefChat: { status: 'updating', runs: entry.briefChat.runs } }
      : view;
  }

  private worktreeOf(task: Pick<TaskState, 'worktree'>): string | undefined {
    const worktree = this.paths.absolute(task.worktree);

    return fs.existsSync(worktree) ? worktree : undefined;
  }
}
