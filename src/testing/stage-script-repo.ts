import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { buildCommandEnv } from '../engine/command-env.js';
import { LoggedShellRunner } from '../process/logged-shell-runner.js';
import { NodeProcessLauncher } from '../process/node-process-launcher.js';
import type { ShellRunResult } from '../process/process-launcher.js';
import { EngineFixtures } from './engine-fixtures.js';
import { GhStub } from './gh-stub.js';
import { ShippedConfig } from './shipped-config.js';
import { TempRepo } from './temp-repo.js';

export type ShippedCommandStage = 'pr' | 'merge';

/**
 * A TempRepo with a bare origin and a task branch checked out in the repo root, which runs the shipped
 * stage scripts from defaults/factory.yaml through LoggedShellRunner with the engine's FAC_* environment.
 */
export class StageScriptRepo {
  readonly gh = GhStub.create();
  private readonly logDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-stage-log-'));

  private constructor(
    readonly repo: TempRepo,
    readonly branch: string,
    /** The main commit the branch was cut from; used as FAC_BASE_REF. */
    readonly baseRef: string,
  ) {}

  /** Creates the repo, pushes main to a bare origin with `files` committed, and checks out `branch` from main. */
  static create(input: { branch: string; files: Record<string, string> }): StageScriptRepo {
    const repo = TempRepo.create({
      workflow: { stages: [{ name: 'cleanup', description: 'Clean up', action: 'cleanup' }] },
      personas: [],
    });
    for (const [relativePath, content] of Object.entries(input.files)) {
      repo.writeFile(relativePath, content);
    }
    repo.commitAll('add shared files');
    repo.addBareOrigin();
    const baseRef = repo.git('rev-parse', 'HEAD');
    repo.git('checkout', '-q', '-b', input.branch);
    return new StageScriptRepo(repo, input.branch, baseRef);
  }

  commitOnBranch(input: { files: Record<string, string>; message: string }): void {
    for (const [relativePath, content] of Object.entries(input.files)) {
      this.repo.writeFile(relativePath, content);
    }
    this.repo.commitAll(input.message);
  }

  head(): string {
    return this.repo.git('rev-parse', 'HEAD');
  }

  isRebaseInProgress(): boolean {
    return ['rebase-merge', 'rebase-apply'].some((name) =>
      fs.existsSync(path.resolve(this.repo.root, this.repo.git('rev-parse', '--git-path', name))),
    );
  }

  /** Runs the stage's `run` script from defaults/factory.yaml. The run log goes to a temp dir outside the repo. */
  runStage(stage: ShippedCommandStage): Promise<ShellRunResult> {
    const config = ShippedConfig.load();
    const task = EngineFixtures.task({
      id: 'T-001',
      title: 'Add login',
      branch: this.branch,
      baseRef: this.baseRef,
      worktree: '.',
    });
    const env = {
      ...buildCommandEnv({ task, workflow: config.workflow, paths: this.repo.paths, cliArgv: ['fac'] }),
      PATH: `${this.gh.binDir}:${process.env['PATH'] ?? ''}`,
    };
    const shell = new LoggedShellRunner(new NodeProcessLauncher({ killGraceMs: 200 }));
    return shell.run({
      command: ShippedConfig.commandStage(config, stage).run,
      cwd: this.repo.root,
      env,
      logPath: path.join(this.logDir, `${stage}.jsonl`),
      shouldStop: () => false,
    });
  }

  remove(): void {
    this.repo.remove();
    this.gh.remove();
    fs.rmSync(this.logDir, { recursive: true, force: true });
  }
}
