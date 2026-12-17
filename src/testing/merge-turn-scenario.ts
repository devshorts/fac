import fs from 'node:fs';
import path from 'node:path';
import { onTestFinished } from 'vitest';

import type { TaskState } from '../tasks/task-state.js';
import type { ScriptedRun } from './fake-runner.js';

import { GhPullRequestService } from '../github/gh-pull-request-service.js';
import { DriverHarness } from './driver-harness.js';
import { GhStub } from './gh-stub.js';
import { ShippedDelivery } from './shipped-delivery.js';
import { SizedWorkflow } from './sized-workflow.js';

const CHECK_SCRIPT = 'check.sh';

export interface MergeTurnScenarioInput {
  /** Committed on main before any task starts. */
  files: Record<string, string>;
  /** Shell that vars.check runs at the root of a checkout; its exit code is the check's. */
  check: string;
}

/** What a task's builder commits. */
export interface TaskChange {
  files?: Record<string, string>;
  remove?: readonly string[];
}

/** Records when the check starts and ends, so a test can count the runs and see that none overlap. */
function checkScript(check: string, log: string): string {
  return `echo start >> "${log}"\n(${check})\ncode=$?\necho end >> "${log}"\nexit $code\n`;
}

/**
 * The shipped build, review, pr, ci and merge stages, with their gates, over a real bare origin whose main
 * moves when a task merges. The running test removes it when it ends.
 */
export class MergeTurnScenario {
  readonly harness: DriverHarness;
  private readonly gh = GhStub.create({ prNumber: 7, squashMerges: true });

  private get checkLogFile(): string {
    return path.join(this.gh.binDir, 'checks.log');
  }

  constructor(input: MergeTurnScenarioInput) {
    const workflow = ShippedDelivery.workflow(this.gh);
    const vars = { ...workflow.vars, check: `sh ${CHECK_SCRIPT}` };

    this.harness = DriverHarness.create({
      workflow: { ...workflow, vars },
      personas: SizedWorkflow.personas(),
      cliArgv: ShippedDelivery.CLI_ARGV,
      pullRequests: deps => new GhPullRequestService({ ...deps, env: { PATH: this.gh.path() } }),
    });

    onTestFinished(async () => {
      await this.harness.dispose();
      this.gh.remove();
    });

    const { repo } = this.harness;
    const files = { ...input.files, [CHECK_SCRIPT]: checkScript(input.check, this.checkLogFile) };
    repo.commitIn(repo.root, { files, message: 'add shared files' });
    repo.addBareOrigin();
  }

  /** How many agent runs the task recorded for `stage`. */
  static personaRuns(task: TaskState, stage: string): number {
    return task.runs.filter(run => run.stage === stage && run.kind === 'persona').length;
  }

  /** Drives a new task, whose builder commits `change`, to its merge approval and approves it. */
  async approvedTask(title: string, change: TaskChange): Promise<TaskState> {
    const { harness } = this;
    const task = harness.newTask(title);
    harness.runner.enqueue(this.build(title, change), ...SizedWorkflow.runs({ stages: ['structure', 'review', 'ci'] }));

    const waiting = await harness.drive(task.id);
    if (waiting.status !== 'awaiting_gate') {
      throw new Error(`${task.id} is ${waiting.status} at ${waiting.stage}: ${waiting.note ?? ''}`);
    }
    harness.app.approve(task.id, 'cli');

    return waiting;
  }

  /** `start` and `end` of every check run, in order. */
  checkLog(): string[] {
    return fs.existsSync(this.checkLogFile) ? fs.readFileSync(this.checkLogFile, 'utf8').trim().split('\n') : [];
  }

  /** Drives the tasks at once, then the held ones again, as the queue does, until none waits for another task. */
  async driveTogether(tasks: readonly TaskState[]): Promise<TaskState[]> {
    const rested = await Promise.all(tasks.map(task => this.harness.drive(task.id)));
    if (rested.every(task => task.status !== 'awaiting_tasks')) {
      return rested;
    }

    const held = await this.driveTogether(rested.filter(task => task.status === 'awaiting_tasks'));

    return rested.map(task => held.find(later => later.id === task.id) ?? task);
  }

  /** The branches gh was asked to merge, in order. */
  mergedBranches(): (string | undefined)[] {
    return this.gh
      .calls()
      .filter(call => call.startsWith('pr merge'))
      .map(call => call.split(' ')[2]);
  }

  /** Files at the tip of origin's main. */
  originFiles(): string[] {
    return this.harness.repo.originGit('ls-tree', '-r', '--name-only', 'main').split('\n');
  }

  private build(message: string, change: TaskChange): ScriptedRun {
    const during = ({ cwd }: { cwd: string }): void => {
      change.remove?.forEach(file => {
        fs.rmSync(path.join(cwd, file));
      });

      this.harness.repo.commitIn(cwd, { files: change.files ?? {}, message });
    };

    return { turns: [{ text: 'Built.', during }] };
  }
}
