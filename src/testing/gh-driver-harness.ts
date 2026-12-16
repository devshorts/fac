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
  store?: DriverHarnessInput['store'];
}

/** A DriverHarness whose gh is a GhStub; the running test removes both when it ends. */
export class GhDriverHarness {
  readonly gh: GhStub;
  readonly h: DriverHarness;

  constructor(options: GhDriverHarnessOptions = {}) {
    this.gh = GhStub.create(options.gh);

    this.h = DriverHarness.create({
      workflow: options.workflow ?? BUILD_WORKFLOW,
      personas: [options.persona ?? BUILDER],
      store: options.store,
      pullRequests: launcher => new GhPullRequestService({ launcher, env: { PATH: this.gh.path() } }),
    });

    onTestFinished(async () => {
      await this.h.dispose();
      this.gh.remove();
    });
  }
}
