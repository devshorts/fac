import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { ShellRunResult } from '../process/process-launcher.js';
import type { GateQuestions } from '../tasks/gate-questions.js';
import type { TaskState } from '../tasks/task-state.js';

import { TaskScopes } from '../engine/driver/checks/task-scopes.js';
import { buildCommandEnv, runsScopeChecks } from '../engine/driver/stage/command-env.js';
import { processEnvironment } from '../env/process.environment.js';
import { CliGitService } from '../git/cli-git-service.js';
import { LoggedShellRunner } from '../process/logged-shell-runner.js';
import { NodeProcessLauncher } from '../process/node-process-launcher.js';
import { FileTaskStore } from '../tasks/file-task-store.js';
import { GATE_QUESTIONS_FILE } from '../tasks/gate-questions.js';
import { TASK_BRIEF_FILE } from '../tasks/task-brief.js';
import { CountingIdEnv } from './counting-id-env.js';
import { EngineFixtures } from './engine-fixtures.js';
import { GhStub } from './gh-stub.js';
import { ShippedConfig } from './shipped-config.js';
import { TempRepo } from './temp-repo.js';

export type ShippedCommandStage = 'merge' | 'pr';

/** Values the shipped workflow leaves empty. */
export interface StageScriptValues {
  setup?: string;
  /** vars.check */
  check?: string;
  /** vars.mergeCheck */
  mergeCheck?: string;
  /** vars.autoMerge */
  autoMerge?: string;
  /** vars.skipMergeChecks */
  skipMergeChecks?: string;
  /** vars.updateBranch: '', 'merge' or 'rebase' */
  updateBranch?: string;
  /** vars.allowUnsignedCommits */
  allowUnsignedCommits?: string;
  /** The task's branchMoved, seen as FAC_BRANCH_MOVED. */
  branchMoved?: boolean;
}

/** What the engine starts for a command stage. */
export interface StageCommand {
  command: string;
  cwd: string;
  env: Record<string, string>;
}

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
  private readonly config = ShippedConfig.load();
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

  /** A JSON file of the task folder; undefined when it does not exist. */
  readTaskJson(name: string): unknown {
    const raw = this.store.readTaskFile(this.task.id, name);

    return raw === undefined ? undefined : JSON.parse(raw);
  }

  remove(): void {
    this.repo.remove();
    this.gh.remove();
    fs.rmSync(this.logDir, { recursive: true, force: true });
  }

  removeTaskFile(name: string): void {
    this.store.removeTaskFile(this.task.id, name);
  }

  /** Runs the stage's `beforeGate` script from defaults/factory.yaml, which finds programs on `searchPath`. */
  runBeforeGate(stage: string, searchPath: string): Promise<ShellRunResult> {
    const { workflow } = this.config;
    const { task, cliArgv } = this;

    const command: StageCommand = {
      command: ShippedConfig.beforeGate(this.config, stage).run,
      cwd: this.repo.root,
      env: { ...buildCommandEnv({ task, workflow, paths: this.repo.paths, cliArgv }), PATH: searchPath },
    };

    return this.runLogged(command, `${stage}-before-gate`);
  }

  /**
   * Runs the stage's `run` script from defaults/factory.yaml. As the engine does, FAC_VAR_CHECK also runs the scope
   * checks when the task touches a scope that needs them. The run log goes to a temp dir outside the repo.
   */
  async runStage(stage: ShippedCommandStage, values: StageScriptValues = {}): Promise<ShellRunResult> {
    const touched = await new TaskScopes({
      paths: this.repo.paths,
      workflow: this.config.workflow,
      git: new CliGitService(processEnvironment()),
      store: this.store,
      personas: this.config.personas,
    }).touchedBy(this.task);

    return this.runLogged(this.stageCommand(stage, values, runsScopeChecks({ kind: 'command' }, touched)), stage);
  }

  /** The stage's `run` script from defaults/factory.yaml with the engine's FAC_* environment and gh stubbed on PATH. */
  stageCommand(stage: ShippedCommandStage, values: StageScriptValues = {}, scopeChecks = false): StageCommand {
    const { workflow, ...config } = this.config;

    const {
      setup = workflow.setup,
      check = workflow.vars.check ?? '',
      mergeCheck = workflow.vars.mergeCheck ?? '',
      autoMerge = workflow.vars.autoMerge ?? '',
      skipMergeChecks = workflow.vars.skipMergeChecks ?? '',
      updateBranch = workflow.vars.updateBranch ?? '',
      allowUnsignedCommits = workflow.vars.allowUnsignedCommits ?? '',
      branchMoved = false,
    } = values;

    const vars = {
      ...workflow.vars,
      check,
      mergeCheck,
      autoMerge,
      skipMergeChecks,
      updateBranch,
      allowUnsignedCommits,
    };

    const configured = { ...workflow, setup, vars };
    const { cliArgv } = this;
    const task: TaskState = branchMoved ? { ...this.task, branchMoved } : this.task;

    return {
      command: ShippedConfig.commandStage({ ...config, workflow }, stage).run,
      cwd: this.repo.root,
      env: {
        ...buildCommandEnv({ task, workflow: configured, paths: this.repo.paths, cliArgv, scopeChecks }),
        PATH: this.gh.path(),
      },
    };
  }

  /** Starts the stage as the child of a process that stands in for the driver, so a test can kill that process alone. */
  startUnderDriver(stage: ShippedCommandStage, values: StageScriptValues): ChildProcess {
    const { command, cwd, env } = this.stageCommand(stage, values);

    return spawn('sh', ['-c', 'sh -c "$STAGE_COMMAND"; exit "$?"'], {
      cwd,
      env: { ...processEnvironment(), ...env, STAGE_COMMAND: command },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
  }

  /** The path of a file in the task folder. */
  taskFile(name: string): string {
    return path.join(this.repo.paths.taskDir(this.task.id), name);
  }

  /** Puts the task at the stage of `gate`, whose questions its persona has just written. */
  waitAtGate(gate: GateQuestions): void {
    this.store.save({ ...this.task, stage: gate.stage, status: 'running' });
    this.writeTaskFile(GATE_QUESTIONS_FILE, JSON.stringify(gate));
  }

  /** Writes a file into the task folder, e.g. plan.md or pr-description.md. */
  writeTaskFile(name: string, content: string): void {
    this.store.writeTaskFile(this.task.id, name, content);
  }

  private runLogged(command: StageCommand, logName: string): Promise<ShellRunResult> {
    const shell = new LoggedShellRunner(
      new NodeProcessLauncher({ environment: processEnvironment(), killGraceMs: 200 }),
      new CountingIdEnv()
    );

    return shell.run({
      ...command,
      logPath: path.join(this.logDir, `${logName}.jsonl`),
      shouldStop: () => false,
    });
  }
}

function stackFields(below: StackedOn | undefined): Partial<TaskState> {
  return below === undefined
    ? {}
    : { parent: PARENT_ID, dependsOn: [below.id], stack: { taskId: below.id, branch: below.branch, landed: false } };
}
