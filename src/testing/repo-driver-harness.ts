import fs from 'node:fs';

import type { RunnerKind, TaskSize } from '../config/schema.js';
import { type DriverDeps, TaskDriver } from '../engine/driver.js';
import { FactoryApp } from '../engine/factory-app.js';
import type { RuntimeEnv } from '../env/runtime-env.js';
import { systemTimerScheduler } from '../env/timer-scheduler.js';
import { CliGitService } from '../git/cli-git-service.js';
import { GhPullRequestService } from '../github/gh-pull-request-service.js';
import type { PullRequestService } from '../github/pull-request-service.js';
import type { FactoryPaths } from '../paths/factory-paths.js';
import { LoggedShellRunner } from '../process/logged-shell-runner.js';
import type { ProcessLauncher } from '../process/process-launcher.js';
import type { AgentRunner } from '../runners/runner.js';
import { FileTaskStore } from '../tasks/file-task-store.js';
import type { InboxEvent, TaskState } from '../tasks/task-state.js';
import type { TaskStore } from '../tasks/task-store.js';
import { RecordingDriverStarter } from './recording-driver-starter.js';
import type { CommitInput, TempRepo } from './temp-repo.js';

export interface RepoDriverHarnessDeps {
  repo: TempRepo;
  env: RuntimeEnv;
  launcher: ProcessLauncher;
  runners: Record<RunnerKind, AgentRunner>;
  store?: (paths: FactoryPaths, env: RuntimeEnv) => TaskStore;
  /** Defaults to GhPullRequestService on the harness launcher. */
  pullRequests?: (launcher: ProcessLauncher) => PullRequestService;
}

/** A TempRepo wired to the real store, git and shell; subclasses choose the runners, env and launcher. */
export class RepoDriverHarness {
  readonly starter = new RecordingDriverStarter();
  readonly env: RuntimeEnv;
  readonly launcher: ProcessLauncher;
  readonly runners: Record<RunnerKind, AgentRunner>;
  readonly store: TaskStore;
  readonly pullRequests: PullRequestService;
  readonly app: FactoryApp;
  readonly repo: TempRepo;

  protected constructor(deps: RepoDriverHarnessDeps) {
    this.repo = deps.repo;
    this.env = deps.env;
    this.launcher = deps.launcher;
    this.runners = deps.runners;
    this.store = (deps.store ?? ((paths, env) => new FileTaskStore(paths, env)))(this.repo.paths, this.env);
    this.pullRequests = (deps.pullRequests ?? ((launcher) => new GhPullRequestService({ launcher })))(this.launcher);
    this.app = new FactoryApp({
      paths: this.repo.paths,
      config: this.repo.loadConfig(),
      store: this.store,
      git: new CliGitService(),
      shell: new LoggedShellRunner(this.launcher),
      runners: this.runners,
      launcher: this.launcher,
      pullRequests: this.pullRequests,
      env: this.env,
      cliArgv: ['fac'],
      driverStarter: this.starter,
      timers: systemTimerScheduler,
    });
  }

  /** A held task, so the queue never auto-starts it. */
  newTask(title = 'Add login', size?: TaskSize): TaskState {
    return this.app.newTask({ title, brief: 'Let users log in.', hold: { source: 'cli' }, after: [], size }).task;
  }

  drive(taskId: string): Promise<TaskState> {
    return this.driver(this.task(taskId)).drive(taskId);
  }

  /** A driver for the task's workflow; a change task when no task is given. */
  driver(task: Pick<TaskState, 'kind'> = { kind: 'change' }): TaskDriver {
    const { paths, config } = this.app;
    const deps: DriverDeps = {
      paths,
      config,
      store: this.store,
      git: new CliGitService(),
      shell: new LoggedShellRunner(this.launcher),
      runners: this.runners,
      launcher: this.launcher,
      pullRequests: this.pullRequests,
      env: this.env,
      cliArgv: ['fac'],
    };
    return TaskDriver.forTask(deps, task);
  }

  task(taskId: string): TaskState {
    return this.store.load(taskId);
  }

  taskFile(taskId: string, name: string): string | undefined {
    return this.store.readTaskFile(taskId, name);
  }

  append(taskId: string, event: InboxEvent): void {
    this.store.appendInbox(taskId, event);
  }

  at(): string {
    return this.env.now().toISOString();
  }

  worktreePath(task: TaskState): string {
    return this.repo.paths.absolute(task.worktree);
  }

  worktreeExists(task: TaskState): boolean {
    return fs.existsSync(this.worktreePath(task));
  }

  worktreeGit(task: TaskState, ...args: string[]): string {
    return this.repo.gitIn(this.worktreePath(task), ...args);
  }

  commitInWorktree(task: TaskState, input: CommitInput): void {
    this.repo.commitIn(this.worktreePath(task), input);
  }

  dispose(): void {
    this.repo.remove();
  }
}
