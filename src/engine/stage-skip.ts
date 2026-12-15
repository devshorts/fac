import type { SkipUnless, Stage } from '../config/schema.js';
import type { TaskState } from '../tasks/task-state.js';

type SizedTask = Pick<TaskState, 'size' | 'runs'>;

function sizeSkipReason(stage: Stage, task: SizedTask): string | undefined {
  if (stage.sizes === undefined || task.size === undefined || stage.sizes.includes(task.size.value)) return undefined;
  return `size ${task.size.value} is not in [${stage.sizes.join(', ')}]`;
}

/** A missing signal counts as YES, like a missing NEEDS_HUMAN: the stage runs. */
function signalSkipReason(condition: SkipUnless, task: SizedTask): string | undefined {
  const last = task.runs.findLast((run) => run.stage === condition.stage);
  if (last === undefined || last.kind === 'skipped') return `"${condition.stage}" did not run`;
  if (last.flags?.[condition.signal] === false) return `"${condition.stage}" reported ${condition.signal}: NO`;
  return undefined;
}

/** Why the stage does not run for this task; undefined when it runs. The size check comes first. */
export function stageSkipReason(input: { stage: Stage; task: SizedTask }): string | undefined {
  const { stage, task } = input;
  return sizeSkipReason(stage, task) ?? (stage.skipUnless === undefined ? undefined : signalSkipReason(stage.skipUnless, task));
}
