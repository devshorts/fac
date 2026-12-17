import path from 'node:path';
import { onTestFinished } from 'vitest';

import type { TaskState } from '../tasks/task-state.js';
import type { PersonaInput, WorkflowInput } from './temp-repo.js';

import { GhPullRequestService } from '../github/gh-pull-request-service.js';
import { TASK_BRIEF_FILE } from '../tasks/task-brief.js';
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
  /** Defaults to one builder that declares no writes. */
  personas?: PersonaInput[];
  /** When true, gh is not on the PATH the pull request service uses. */
  ghMissing?: boolean;
  store?: DriverHarnessInput['store'];
  env?: DriverHarnessInput['env'];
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
      personas: options.personas ?? [BUILDER],
      store: options.store,
      env: options.env,
      pullRequests: deps => new GhPullRequestService({ ...deps, env: { PATH: pathEnv } }),
    });

    onTestFinished(async () => {
      await this.h.dispose();
      this.gh.remove();
    });
  }

  brief(taskId: string): string | undefined {
    return this.h.taskFile(taskId, TASK_BRIEF_FILE);
  }

  /** Saves the task with the patch applied and returns what it saved. */
  save(taskId: string, patch: Partial<TaskState>): TaskState {
    const next = { ...this.h.task(taskId), ...patch };
    this.h.store.save(next);

    return next;
  }
}
