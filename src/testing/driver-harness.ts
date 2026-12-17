import type { RuntimeEnv } from '../env/runtime-env.js';
import type { TimerScheduler } from '../env/timer-scheduler.js';
import type { BranchChecks } from '../github/branch-checks.js';
import type { GhPullRequestServiceDeps } from '../github/gh-pull-request-service.js';
import type { PullRequestService } from '../github/pull-request-service.js';
import type { FactoryPaths } from '../paths/factory-paths.js';
import type { TaskStore } from '../tasks/task-store.js';

import { processEnvironment } from '../env/process.environment.js';
import { NodeProcessLauncher } from '../process/node-process-launcher.js';
import { CountingIdEnv } from './counting-id-env.js';
import { FakeRunner } from './fake-runner.js';
import { RepoDriverHarness } from './repo-driver-harness.js';
import { TempRepo, type TempRepoInput } from './temp-repo.js';

export interface DriverHarnessInput extends TempRepoInput {
  store?: (paths: FactoryPaths, env: RuntimeEnv) => TaskStore;
  pullRequests?: (deps: Pick<GhPullRequestServiceDeps, 'git' | 'launcher'>) => PullRequestService;
  branchChecks?: BranchChecks;
  /** Defaults to a CountingIdEnv. */
  env?: RuntimeEnv;
  /** argv prefix that commands see as FAC_CLI, e.g. BuiltCli.argv; defaults to `fac`. */
  cliArgv?: readonly string[];
  /** Paces the waits of the app; defaults to the system timers. */
  timers?: TimerScheduler;
}

/** RepoDriverHarness with FakeRunner standing in for both agent CLIs. */
export class DriverHarness extends RepoDriverHarness {
  private constructor(
    repo: TempRepo,
    input: Pick<DriverHarnessInput, 'branchChecks' | 'cliArgv' | 'env' | 'pullRequests' | 'store' | 'timers'>,
    readonly runner: FakeRunner
  ) {
    super({
      repo,
      env: input.env ?? new CountingIdEnv(),
      launcher: new NodeProcessLauncher({ environment: processEnvironment(), killGraceMs: 200 }),
      runners: { claude: runner, agy: runner, ollama: runner },
      store: input.store,
      pullRequests: input.pullRequests,
      cliArgv: input.cliArgv,
      timers: input.timers,
      branchChecks: input.branchChecks,
    });
  }

  static create(input: DriverHarnessInput): DriverHarness {
    return new DriverHarness(TempRepo.create(input), input, new FakeRunner('claude'));
  }

  /** A harness over an existing repo, e.g. one from TempRepo.createInitialized. */
  static fromRepo(repo: TempRepo): DriverHarness {
    return new DriverHarness(repo, {}, new FakeRunner('claude'));
  }
}
