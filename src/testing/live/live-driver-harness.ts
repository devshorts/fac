import { processEnvironment } from '../../env/process.environment.js';
import { systemEnv } from '../../env/runtime-env.js';
import { NodeProcessLauncher } from '../../process/node-process-launcher.js';
import { createRunners } from '../../runners/runner-registry.js';
import { RepoDriverHarness } from '../repo-driver-harness.js';
import { TempRepo, type TempRepoInput } from '../temp-repo.js';

const LIVE_KILL_GRACE_MS = 2000;

export interface LiveDriverHarnessInput extends TempRepoInput {
  /** From LiveCli.requirePath(). */
  claudePath?: string;
  agyPath?: string;
}

/**
 * RepoDriverHarness wired to the real claude and agy runners. Uses systemEnv because claude rejects a non-UUID
 * --session-id.
 */
export class LiveDriverHarness extends RepoDriverHarness {
  static create(input: LiveDriverHarnessInput): LiveDriverHarness {
    const launcher = new NodeProcessLauncher({ environment: processEnvironment(), killGraceMs: LIVE_KILL_GRACE_MS });

    return new LiveDriverHarness({
      repo: TempRepo.create(input),
      env: systemEnv,
      launcher,
      runners: createRunners({
        launcher,
        env: systemEnv,
        pathEnv: processEnvironment().PATH,
        claudePath: input.claudePath,
        agyPath: input.agyPath,
      }),
    });
  }

  async disposeLive(): Promise<void> {
    await this.launcher.killAll();
    this.repo.remove();
  }
}
