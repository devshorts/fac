import type { GhStub } from './gh-stub.js';

import { isCommandStage, type Stage, type Workflow } from '../config/schema.js';
import { ShippedConfig } from './shipped-config.js';

const STAGES: ReadonlySet<string> = new Set(['build', 'review', 'pr', 'ci', 'merge']);

function withStubbedGh(stage: Stage, gh: GhStub): Stage {
  return isCommandStage(stage) ? { ...stage, run: `export PATH="${gh.path()}"\n${stage.run}` } : stage;
}

/** What a scenario needs to drive tasks through the shipped stages from build to merge. */
export const ShippedDelivery = {
  /**
   * Stands in for FAC_CLI: `fac git -- <args>` runs plain git, and every other fac command fails. Without it the
   * stages run whatever fac is installed on the machine.
   */
  CLI_ARGV: ['sh', '-c', '[ "$1" = git ] || exit 1; shift 2; exec git "$@"', 'fac'],

  /** The shipped workflow cut down to build, review, pr, ci and merge, with gh stubbed on PATH. */
  workflow(gh: GhStub): Workflow {
    const { workflow } = ShippedConfig.load();
    const stages = workflow.stages.filter(stage => STAGES.has(stage.name)).map(stage => withStubbedGh(stage, gh));

    return { ...workflow, stages };
  },
};
