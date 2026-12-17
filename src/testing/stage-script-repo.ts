import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { ShellRunResult } from '../process/process-launcher.js';
import type { TaskState } from '../tasks/task-state.js';

import { varEnvName } from '../config/command-env-names.js';
import { buildCommandEnv } from '../engine/command-env.js';
import { processEnvironment } from '../env/process.environment.js';
import { LoggedShellRunner } from '../process/logged-shell-runner.js';
import { NodeProcessLauncher } from '../process/node-process-launcher.js';
import { FileTaskStore } from '../tasks/file-task-store.js';
import { TASK_BRIEF_FILE } from '../tasks/task-brief.js';
import { CountingIdEnv } from './counting-id-env.js';
import { EngineFixtures } from './engine-fixtures.js';
import { GhStub } from './gh-stub.js';
import { ShippedConfig } from './shipped-config.js';
import { TempRepo } from './temp-repo.js';

export type ShippedCommandStage = 'merge' | 'pr';

const TASK_ID = 'T-001';
const PARENT_ID = 'T-090';
const BRIEF = '# Add login\n\n## Problem\nLet users log in.\n';

/** The task below a stacked one, and the branch it pushed. */
export interface StackedOn {
  id: string;
  branch: string;
}

export interface StageScriptRepoInput {
  branch: string;
  files: Record<string, string>;
  cliArgv: readonly string[];
  /** Makes the task part of a split task, built on this pushed branch; FAC_BASE_REF is then its head. */
  stackedOn?: StackedOn;
}

interface StageScriptRepoParts {
  repo: TempRepo;
  task: TaskState;
  /** The other tasks in the store. */
  others: readonly TaskState[];
  cliArgv: readonly string[];
}

/**
 * A TempRepo with a bare origin, a task branch checked out in the repo root and that task in the store (with its
 * brief.md), which runs the shipped stage scripts from defaults/factory.yaml through LoggedShellRunner with the
 * engine's FAC_* environment.
 */
export class StageScriptRepo {
  /** The commit the branch was cut from; used as FAC_BASE_REF. */
  readonly baseRef: string;
  readonly branch: string;
  readonly gh = GhStub.create();
  readonly repo: TempRepo;
  private readonly cliArgv: readonly string[];
  private readonly initialIds: ReadonlySet<string>;
  private readonly logDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-stage-log-'));
  private readonly store: FileTaskStore;
  private readonly task: TaskState;

  private constructor(parts: StageScriptRepoParts) {
    this.repo = parts.repo;
    this.task = parts.task;
    this.branch = parts.task.branch;
    this.baseRef = parts.task.baseRef;
    this.cliArgv = parts.cliArgv;
    this.store = new FileTaskStore(parts.repo.paths, new CountingIdEnv());
    const tasks = [parts.task, ...parts.others];
    this.initialIds = new Set(tasks.map(({ id }) => id));

    for (const task of tasks) {
      fs.mkdirSync(parts.repo.paths.taskDir(task.id), { recursive: true });
      this.store.init(task);
    }
    this.writeTaskFile(TASK_BRIEF_FILE, BRIEF);
  }

  /**
   * Creates the repo, pushes main to a bare origin with `files` committed, and checks out `branch` from main, or from
   * the stackedOn branch, which it pushes with one commit.
   * cliArgv runs fac for the stage scripts (FAC_CLI), e.g. BuiltCli.argv.
   */
  static create(input: StageScriptRepoInput): StageScriptRepo {
    const repo = TempRepo.create({
      workflow: { stages: [{ name: 'cleanup', description: 'Clean up', action: 'cleanup' }] },
      personas: [],
    });

    for (const [relativePath, content] of Object.entries(input.files)) {
      repo.writeFile(relativePath, content);
    }
    repo.commitAll('add shared files');
    repo.addBareOrigin();
    const others = input.stackedOn === undefined ? [] : StageScriptRepo.pushBelow(repo, input.stackedOn);
    const baseRef = repo.git('rev-parse', 'HEAD');
    repo.git('checkout', '-q', '-b', input.branch);

    const task = EngineFixtures.task({
      id: TASK_ID,
      title: 'Add login',
      branch: input.branch,
      baseRef,
      worktree: '.',
      ...stackFields(input.stackedOn),
    });

    return new StageScriptRepo({ repo, task, others, cliArgv: input.cliArgv });
  }

  /** Pushes the branch below with one commit, leaves it checked out, and returns the parent and the task below. */
  private static pushBelow(repo: TempRepo, { id, branch }: StackedOn): TaskState[] {
    repo.git('checkout', '-q', '-b', branch);
    repo.commitIn(repo.root, { files: { 'below.txt': 'below\n' }, message: 'add below' });
    repo.git('push', '-q', 'origin', branch);

    return [
      EngineFixtures.task({ id: PARENT_ID, title: 'Add accounts', branch: `factory/${PARENT_ID}` }),
      EngineFixtures.task({ id, title: 'Add sessions', branch, parent: PARENT_ID }),
    ];
  }

  /** Makes every later `fac` command in the repo fail, because it cannot load its config. */
  breakFactoryConfig(): void {
    this.repo.writeFile('.factory/factory.yaml', 'stages: []\n');
  }

  commitOnBranch(input: { files: Record<string, string>; message: string }): void {
    for (const [relativePath, content] of Object.entries(input.files)) {
      this.repo.writeFile(relativePath, content);
    }
    this.repo.commitAll(input.message);
  }

  /** The tasks the stage scripts created, each with its brief.md. */
  createdTasks(): { task: TaskState; brief: string | undefined }[] {
    return this.store
      .list()
      .filter(task => !this.initialIds.has(task.id))
      .map(task => ({ task, brief: this.store.readTaskFile(task.id, TASK_BRIEF_FILE) }));
  }

  head(): string {
    return this.repo.git('rev-parse', 'HEAD');
  }

  isRebaseInProgress(): boolean {
    return ['rebase-merge', 'rebase-apply'].some(name =>
      fs.existsSync(path.resolve(this.repo.root, this.repo.git('rev-parse', '--git-path', name)))
    );
  }

  remove(): void {
    this.repo.remove();
    this.gh.remove();
    fs.rmSync(this.logDir, { recursive: true, force: true });
  }

  removeTaskFile(name: string): void {
    this.store.removeTaskFile(this.task.id, name);
  }

  /** Runs the stage's `run` script from defaults/factory.yaml, with `vars` overriding its vars. The run log goes to a temp dir outside the repo. */
  runStage(stage: ShippedCommandStage, vars: Record<string, string> = {}): Promise<ShellRunResult> {
    const config = ShippedConfig.load();

    const env = {
      ...buildCommandEnv({ task: this.task, workflow: config.workflow, paths: this.repo.paths, cliArgv: this.cliArgv }),
      ...Object.fromEntries(Object.entries(vars).map(([key, value]) => [varEnvName(key), value])),
      PATH: `${this.gh.binDir}:${processEnvironment().PATH ?? ''}`,
    };

    const shell = new LoggedShellRunner(
      new NodeProcessLauncher({ environment: processEnvironment(), killGraceMs: 200 })
    );

    return shell.run({
      command: ShippedConfig.commandStage(config, stage).run,
      cwd: this.repo.root,
      env,
      logPath: path.join(this.logDir, `${stage}.jsonl`),
      shouldStop: () => false,
    });
  }

  /** Writes a file into the task folder, e.g. plan.md or pr-description.md. */
  writeTaskFile(name: string, content: string): void {
    this.store.writeTaskFile(this.task.id, name, content);
  }
}

function stackFields(below: StackedOn | undefined): Partial<TaskState> {
  return below === undefined
    ? {}
    : { parent: PARENT_ID, dependsOn: [below.id], stack: { taskId: below.id, branch: below.branch, landed: false } };
}
