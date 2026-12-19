import fs from 'node:fs';

import type { RunnerKind, TaskSize } from '../config/schema.js';
import type { StartMode } from '../engine/driver/detached-driver-starter.js';
import type { DriveOutcome } from '../engine/engine-contracts.js';
import type { RuntimeEnv } from '../env/runtime-env.js';
import type { TimerScheduler } from '../env/timer-scheduler.js';
import type { BranchChecks } from '../github/branch-checks.js';
import type { PullRequestService } from '../github/pull-request-service.js';
import type { FactoryPaths } from '../paths/factory-paths.js';
import type { ProcessLauncher } from '../process/process-launcher.js';
import type { AgentRunner } from '../runners/runner.js';
import type { InboxEvent, TaskState, TaskStatus } from '../tasks/task-state.js';
import type { DriverLock, TaskStore } from '../tasks/task-store.js';
import type { CommitInput, TempRepo } from './temp-repo.js';

import { FactoryApp } from '../engine/app/factory-app.js';
import { type DriverDeps, TaskDriver } from '../engine/driver/driver.js';
import { processEnvironment } from '../env/process.environment.js';
import { systemTimerScheduler } from '../env/timer-scheduler.js';
import { CliGitService } from '../git/cli-git-service.js';
import { GhPullRequestService, type GhPullRequestServiceDeps } from '../github/gh-pull-request-service.js';
import { LoggedShellRunner } from '../process/logged-shell-runner.js';
import { FileTaskStore } from '../tasks/file-task-store.js';
import { RecordingDriverStarter } from './recording-driver-starter.js';

export interface RepoDriverHarnessDeps {
  repo: TempRepo;
  env: RuntimeEnv;
  launcher: ProcessLauncher;
  runners: Record<RunnerKind, AgentRunner>;
  store?: (paths: FactoryPaths, env: RuntimeEnv) => TaskStore;
  /** Defaults to GhPullRequestService on the harness launcher and git. */
  pullRequests?: (deps: Pick<GhPullRequestServiceDeps, 'git' | 'launcher'>) => PullRequestService;
  /** Defaults to one that never finds a failure, so no spec calls the developer's gh. */
  branchChecks?: BranchChecks;
  /** argv prefix that commands see as FAC_CLI; defaults to `fac`. */
  cliArgv?: readonly string[];
  /** Paces the waits of the app; defaults to the system timers. */
  timers?: TimerScheduler;
}

const PASSING_CHECKS: BranchChecks = { latestFailure: () => Promise.resolve(undefined) };

interface TrackedDrive {
  settled: Promise<unknown>;
  stop: () => Promise<void>;
}

/** A TempRepo wired to the real store, git and shell; subclasses choose the runners, env and launcher. */
export class RepoDriverHarness {
  readonly app: FactoryApp;
  readonly env: RuntimeEnv;
  readonly launcher: ProcessLauncher;
  readonly pullRequests: PullRequestService;
  readonly repo: TempRepo;
  readonly runners: Record<RunnerKind, AgentRunner>;
  readonly starter = new RecordingDriverStarter();
  readonly store: TaskStore;

  private readonly cliArgv: readonly string[];
  private disposed = false;
  private readonly drives = new Set<TrackedDrive>();

  protected constructor(deps: RepoDriverHarnessDeps) {
    this.cliArgv = deps.cliArgv ?? ['fac'];
    this.repo = deps.repo;
    this.env = deps.env;
    this.launcher = deps.launcher;
    this.runners = deps.runners;
    this.store = (deps.store ?? ((paths, env) => new FileTaskStore(paths, env)))(this.repo.paths, this.env);
    const git = new CliGitService(processEnvironment());
    const pullRequests = deps.pullRequests ?? (input => new GhPullRequestService(input));
    this.pullRequests = pullRequests({ launcher: this.launcher, git });

    this.app = new FactoryApp({
      paths: this.repo.paths,
      config: this.repo.loadConfig(),
      store: this.store,
      git,
      shell: new LoggedShellRunner(this.launcher, this.env),
      runners: this.runners,
      launcher: this.launcher,
      pullRequests: this.pullRequests,
      branchChecks: deps.branchChecks ?? PASSING_CHECKS,
      env: this.env,
      cliArgv: this.cliArgv,
      driverStarter: this.starter,
      timers: deps.timers ?? systemTimerScheduler,
    });
  }

  /** Makes state.yaml unreadable to this build, as a save by a newer fac with a new state field does. */
  addUnknownStateField(taskId: string): void {
    fs.appendFileSync(this.repo.paths.stateFile(taskId), 'fieldFromNewerFac: 0\n');
  }

  append(taskId: string, event: InboxEvent): void {
    this.store.appendInbox(taskId, event);
  }

  at(): string {
    return this.env.now().toISOString();
  }

  commitInWorktree(task: TaskState, input: CommitInput): void {
    this.repo.commitIn(this.worktreePath(task), input);
  }

  /** Saves the task as done, removes its clean worktree, then deletes the task. */
  deleteFinished(taskId: string): void {
    this.setStatus(taskId, 'done');
    this.app.clean(taskId, { force: false });
    this.app.deleteTask(taskId);
  }

  /** Stops every drive this harness started, then deletes the repository. */
  async dispose(): Promise<void> {
    this.disposed = true;
    try {
      await this.stopDrives();
    } finally {
      this.repo.remove();
    }
  }

  /** Runs the task until it rests. `driver` defaults to one for the task's workflow. Rejects after dispose(). */
  async drive(taskId: string, driver?: TaskDriver): Promise<TaskState> {
    this.requireRepo();
    const chosen = driver ?? this.driver(this.task(taskId));

    return this.track(chosen.drive(taskId), () => chosen.interrupt());
  }

  /** FactoryApp.drive; dispose() interrupts its driver, as for drive(). Rejects after dispose(). */
  async driveApp(taskId: string, mode?: StartMode): Promise<DriveOutcome> {
    this.requireRepo();

    const driver = this.app.driverFor(taskId);

    return this.track(this.app.drive(taskId, { driver, mode }), () => driver.interrupt());
  }

  /** A driver for the task's workflow; a change task when no task is given. */
  driver(task: Pick<TaskState, 'kind'> = { kind: 'change' }): TaskDriver {
    const { paths, config } = this.app;

    const deps: DriverDeps = {
      paths,
      config,
      store: this.store,
      git: new CliGitService(processEnvironment()),
      shell: new LoggedShellRunner(this.launcher, this.env),
      runners: this.runners,
      launcher: this.launcher,
      pullRequests: this.pullRequests,
      env: this.env,
      timers: systemTimerScheduler,
      cliArgv: this.cliArgv,
    };

    return TaskDriver.forTask(deps, task);
  }

  /** Holds the task's driver lock; throws when it is already held. */
  lock(taskId: string): DriverLock {
    const lock = this.store.acquireLock(taskId);
    if (lock === undefined) {
      throw new Error(`could not lock ${taskId}`);
    }

    return lock;
  }

  /** A held task with an empty brief whose parent is `parentId`. */
  newPart(parentId: string, title: string, after: readonly string[] = []): TaskState {
    return this.app.newTask({ title, brief: '', after, parent: parentId, hold: { source: 'cli' } }).task;
  }

  /** A held task, so the queue never auto-starts it. */
  newTask(title = 'Add login', size?: TaskSize): TaskState {
    return this.app.newTask({ title, brief: 'Let users log in.', hold: { source: 'cli' }, after: [], size }).task;
  }

  setStatus(taskId: string, status: TaskStatus): void {
    this.store.save({ ...this.task(taskId), status });
  }

  task(taskId: string): TaskState {
    return this.store.load(taskId);
  }

  taskFile(taskId: string, name: string): string | undefined {
    return this.store.readTaskFile(taskId, name);
  }

  worktreeExists(task: TaskState): boolean {
    return fs.existsSync(this.worktreePath(task));
  }

  worktreeGit(task: TaskState, ...args: string[]): string {
    return this.repo.gitIn(this.worktreePath(task), ...args);
  }

  worktreePath(task: TaskState): string {
    return this.repo.paths.absolute(task.worktree);
  }

  private requireRepo(): void {
    if (this.disposed) {
      throw new Error('This harness is disposed; its repository is gone');
    }
  }

  private async stopDrives(): Promise<void> {
    const drives = [...this.drives];
    await Promise.all(drives.map(drive => drive.stop()));
    await Promise.allSettled(drives.map(drive => drive.settled));
    // Background children that a drive's last command left behind.
    await this.launcher.killAll();
  }

  private async track<T>(settled: Promise<T>, stop: () => Promise<void>): Promise<T> {
    const drive: TrackedDrive = { settled, stop };
    this.drives.add(drive);
    try {
      return await settled;
    } finally {
      this.drives.delete(drive);
    }
  }
}
