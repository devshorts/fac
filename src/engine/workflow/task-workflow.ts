import type { TaskState } from '../../tasks/task-state.js';

import { type FactoryConfig, type Workflow, WorkflowSchema } from '../../config/schema.js';
import { ONBOARDER_PERSONA, ONBOARDING_FILES } from '../../onboard/onboarding-files.js';

export const SCAN_STAGE = 'scan';
export const PROPOSE_STAGE = 'propose';

/**
 * scan (onboarder, gate auto) -> trial-checks (trial-checks) -> propose (onboarder, gate human) -> apply
 * (apply-onboarding) -> cleanup. Copies baseBranch, branchPrefix, maxParallel, claudeFullMode, claudeExtensions, limits
 * and tui from base; setup is undefined and vars is {} because onboarding proposes those values.
 */
export function onboardWorkflow(base: Workflow): Workflow {
  return WorkflowSchema.parse({
    baseBranch: base.baseBranch,
    branchPrefix: base.branchPrefix,
    maxParallel: base.maxParallel,
    claudeFullMode: base.claudeFullMode,
    claudeExtensions: base.claudeExtensions,
    limits: base.limits,
    tui: base.tui,
    stages: [
      {
        name: SCAN_STAGE,
        description: 'Read the repo and .factory/, and list candidate setup and check commands',
        persona: ONBOARDER_PERSONA,
        writes: [ONBOARDING_FILES.scanNotes, ONBOARDING_FILES.candidates],
      },
      {
        name: 'trial-checks',
        description: 'Run the candidate setup, then each candidate check, in the task worktree',
        action: 'trial-checks',
      },
      {
        name: PROPOSE_STAGE,
        description: 'Draft context, persona notes and factory.yaml values from passing checks; stops for your review',
        persona: ONBOARDER_PERSONA,
        gate: 'human',
        reads: ['brief.md', ONBOARDING_FILES.scanNotes, ONBOARDING_FILES.candidates, ONBOARDING_FILES.trials],
        writes: [ONBOARDING_FILES.proposal, ONBOARDING_FILES.summary],
      },
      {
        name: 'apply',
        description: 'Copy the approved drafts into .factory/ and update factory.yaml, keeping its comments',
        action: 'apply-onboarding',
      },
      {
        name: 'cleanup',
        description: 'Remove the task worktree; the branch is kept, unless the task needed no change',
        action: 'cleanup',
      },
    ],
  });
}

/** The config a task runs under: the repo's own for a change task, the onboarding workflow for an onboard task. */
export function configForTask<C extends Pick<FactoryConfig, 'workflow'>>(config: C, task: Pick<TaskState, 'kind'>): C {
  if (task.kind === 'change') {
    return config;
  }

  return { ...config, workflow: onboardWorkflow(config.workflow) };
}
