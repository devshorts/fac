import fs from 'node:fs';
import path from 'node:path';

import type { TaskState } from '../tasks/task-state.js';
import type { GhStubOptions } from './gh-stub.js';
import type { WorkflowInput } from './temp-repo.js';

import { GhDriverHarness } from './gh-driver-harness.js';

const PLAN: WorkflowInput['stages'][number] = {
  name: 'plan',
  description: 'Plan',
  persona: 'planner',
  gate: 'human',
};

const CLEANUP: WorkflowInput['stages'][number] = { name: 'cleanup', description: 'Clean up', action: 'cleanup' };

export interface NoChangeFixtureOptions {
  gh?: GhStubOptions;
  setup?: string;
  /** Defaults to the plain cleanup stage; undefined for a workflow without one. */
  cleanup?: WorkflowInput['stages'][number] | undefined;
  /** Whether the pr stage has waitForDependencies. */
  prWaits?: boolean;
}

/**
 * plan (persona, human gate, owes plan.md) -> build (command) -> pr (command that pushes) -> cleanup, with readers for
 * what a task that needs no change leaves behind.
 */
export class NoChangeFixture extends GhDriverHarness {
  constructor(options: NoChangeFixtureOptions = {}) {
    const cleanup = 'cleanup' in options ? options.cleanup : CLEANUP;

    super({
      gh: options.gh,
      workflow: {
        setup: options.setup,
        stages: [
          PLAN,
          { name: 'build', description: 'Build', run: 'true' },
          {
            name: 'pr',
            description: 'Open the PR',
            run: 'git push -q origin HEAD && echo opened > "$FAC_TASK_DIR/pr.txt"',
            waitForDependencies: options.prWaits,
          },
          ...(cleanup === undefined ? [] : [cleanup]),
        ],
      },
      personas: [{ name: 'planner', description: 'Plans', prompt: 'You plan.', writes: ['plan.md'] }],
    });
  }

  localBranch(task: TaskState): string {
    return this.h.repo.git('branch', '--list', task.branch);
  }

  /** Scripts a planner that writes plan.md and ends with `NO_CHANGES: YES works as designed`. */
  planNeedsNoChange(during?: () => void): void {
    this.h.runner.enqueue({
      turns: [{ text: 'NO_CHANGES: YES works as designed', files: { 'plan.md': '# No change' }, during }],
    });
  }

  /** Adds a bare origin and pushes the task branch to it. */
  pushBranch(task: TaskState): void {
    this.h.repo.addBareOrigin();
    this.h.repo.git('push', '-q', 'origin', task.branch);
  }

  /** `<stage> <run kind>` of each run, oldest first. */
  runKinds(task: TaskState): string[] {
    return task.runs.map(run => `${run.stage} ${run.kind}`);
  }

  writeInWorktree(task: TaskState, name: string): void {
    fs.writeFileSync(path.join(this.h.worktreePath(task), name), 'work\n');
  }
}
