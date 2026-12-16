import path from 'node:path';
import { onTestFinished } from 'vitest';

import type { PersonaInput, WorkflowInput } from './temp-repo.js';

import { GhPullRequestService } from '../github/gh-pull-request-service.js';
import { DriverHarness, type DriverHarnessInput } from './driver-harness.js';
import { GhStub, type GhStubOptions } from './gh-stub.js';

const BUILD_WORKFLOW: WorkflowInput = {
  stages: [{ name: 'build', description: 'Build', persona: 'builder', gate: 'human' }],
};

const BUILDER: PersonaInput = { name: 'builder', description: 'Builds', prompt: 'You build.' };

export interface GhDriverHarnessOptions {
  gh?: GhStubOptions;
  /** Defaults to one gated stage run by the builder persona. */
  workflow?: WorkflowInput;
  /** Defaults to a builder that declares no writes. */
  persona?: PersonaInput;
  /** When true, gh is not on the PATH the pull request service uses. */
  ghMissing?: boolean;
  store?: DriverHarnessInput['store'];
}

/** A DriverHarness whose gh is a GhStub; the running test removes both when it ends. */
export class GhDriverHarness {
  readonly gh: GhStub;
  readonly h: DriverHarness;

  constructor(options: GhDriverHarnessOptions = {}) {
    this.gh = GhStub.create(options.gh);

    const pathEnv = options.ghMissing === true ? path.join(this.gh.binDir, 'missing') : this.gh.path();

    this.h = DriverHarness.create({
      workflow: options.workflow ?? BUILD_WORKFLOW,
      personas: [options.persona ?? BUILDER],
      store: options.store,
      pullRequests: deps => new GhPullRequestService({ ...deps, env: { PATH: pathEnv } }),
    });

    onTestFinished(async () => {
      await this.h.dispose();
      this.gh.remove();
    });
  }
}
