import fs from 'node:fs';

import { TaskDriver } from '../engine/driver.js';
import { FactoryApp } from '../engine/factory-app.js';
import type { RuntimeEnv } from '../env/runtime-env.js';
import { CliGitService } from '../git/cli-git-service.js';
import type { FactoryPaths } from '../paths/factory-paths.js';
import { LoggedShellRunner } from '../process/logged-shell-runner.js';
import { NodeProcessLauncher } from '../process/node-process-launcher.js';
import { FileTaskStore } from '../tasks/file-task-store.js';
import type { InboxEvent, TaskState } from '../tasks/task-state.js';
import type { TaskStore } from '../tasks/task-store.js';
import { CountingIdEnv } from './counting-id-env.js';
import { FakeRunner } from './fake-runner.js';
import { RecordingDriverStarter } from './recording-driver-starter.js';
import { TempRepo, type TempRepoInput } from './temp-repo.js';

export interface DriverHarnessInput extends TempRepoInput {
  store?: (paths: FactoryPaths, env: RuntimeEnv) => TaskStore;
}

/** A TempRepo wired to the real store, git and shell, with FakeRunner standing in for both agent CLIs. */
export class DriverHarness {
  readonly runner = new FakeRunner('claude');
  readonly starter = new RecordingDriverStarter();
  readonly env = new CountingIdEnv();
  readonly launcher = new NodeProcessLauncher({ killGraceMs: 200 });
  readonly store: TaskStore;
  readonly app: FactoryApp;

  private constructor(
    readonly repo: TempRepo,
    input: DriverHarnessInput,
  ) {
    this.store = (input.store ?? ((paths, env) => new FileTaskStore(paths, env)))(repo.paths, this.env);
    this.app = new FactoryApp({
      paths: repo.paths,
      config: repo.loadConfig(),
      store: this.store,
      git: new CliGitService(),
      shell: new LoggedShellRunner(this.launcher),
      runners: { claude: this.runner, agy: this.runner },
      launcher: this.launcher,
      env: this.env,
      driverStarter: this.starter,
    });
  }

  static create(input: DriverHarnessInput): DriverHarness {
    return new DriverHarness(TempRepo.create(input), input);
  }

  newTask(title = 'Add login'): TaskState {
    return this.app.newTask({ title, brief: 'Let users log in.', start: false });
  }

  drive(taskId: string): Promise<TaskState> {
    return this.driver().drive(taskId);
  }

  driver(): TaskDriver {
    const { paths, config } = this.app;
    return new TaskDriver({
      paths,
      config,
      store: this.store,
      git: new CliGitService(),
      shell: new LoggedShellRunner(this.launcher),
      runners: { claude: this.runner, agy: this.runner },
      launcher: this.launcher,
      env: this.env,
    });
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

  worktreeExists(task: TaskState): boolean {
    return fs.existsSync(this.repo.paths.absolute(task.worktree));
  }

  dispose(): void {
    this.repo.remove();
  }
}
