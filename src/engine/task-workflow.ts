import { type FactoryConfig, type Workflow, WorkflowSchema } from '../config/schema.js';
import { ONBOARDER_PERSONA } from '../onboard/onboarding-files.js';
import type { TaskState } from '../tasks/task-state.js';

export const ONBOARD_STAGE = 'onboard';

/**
 * onboard (persona onboarder, gate human) -> apply (apply-onboarding) -> cleanup. Copies baseBranch, branchPrefix and
 * claudeFullMode from base; setup is undefined and vars is {} because onboarding proposes those values.
 */
export function onboardWorkflow(base: Workflow): Workflow {
  return WorkflowSchema.parse({
    baseBranch: base.baseBranch,
    branchPrefix: base.branchPrefix,
    claudeFullMode: base.claudeFullMode,
    stages: [
      {
        name: ONBOARD_STAGE,
        description: 'Read the repo and draft context, persona notes, and factory.yaml values; stops for your review',
        persona: ONBOARDER_PERSONA,
        gate: 'human',
      },
      {
        name: 'apply',
        description: 'Copy the approved drafts into .factory/ and update factory.yaml, keeping its comments',
        action: 'apply-onboarding',
      },
      { name: 'cleanup', description: 'Remove the task worktree; the branch is kept', action: 'cleanup' },
    ],
  });
}

/** The config a task runs under: the repo's own for a change task, the onboarding workflow for an onboard task. */
export function configForTask<C extends Pick<FactoryConfig, 'workflow'>>(config: C, task: Pick<TaskState, 'kind'>): C {
  if (task.kind === 'change') return config;
  return { ...config, workflow: onboardWorkflow(config.workflow) };
}
