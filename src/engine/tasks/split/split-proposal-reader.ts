import type { TaskStore } from '../../../tasks/task-store.js';

import { parseJson } from '../../../config/parsing/zod-issues.js';
import { checkDependency, tasksById } from '../../../queue/task-queue.js';
import { SPLIT_FILE, type SplitProposal, SplitProposalSchema } from '../../../tasks/split-proposal.js';
import { TaskIdSchema } from '../../../tasks/task-state.js';
import { errorMessage } from '../../errors.js';

export type SplitProposalRead =
  /** No file, or a blank one. */
  | { kind: 'none' }
  | { kind: 'ok'; split: SplitProposal }
  /** reason: one line that starts with 'split.json is invalid: '. */
  | { kind: 'invalid'; reason: string };

type SplitFiles = Pick<TaskStore, 'list' | 'readTaskFile'>;

function briefProblem(store: SplitFiles, taskId: string, { tasks }: SplitProposal): string | undefined {
  const index = tasks.findIndex(({ briefFile }) => (store.readTaskFile(taskId, briefFile) ?? '').trim() === '');

  return index === -1 ? undefined : `tasks.${index}.briefFile: ${tasks[index]?.briefFile} is missing or empty`;
}

/** An entry may wait for an existing task under the rules the split task itself would have to follow. */
function dependencyProblem(store: SplitFiles, taskId: string, { tasks }: SplitProposal): string | undefined {
  const byId = tasksById(store.list());

  for (const [index, { dependsOn }] of tasks.entries()) {
    for (const [at, dependency] of dependsOn.entries()) {
      if (!TaskIdSchema.safeParse(dependency).success) {
        continue;
      }
      try {
        checkDependency(byId, taskId, dependency);
      } catch (error) {
        return `tasks.${index}.dependsOn.${at}: ${errorMessage(error)}`;
      }
    }
  }

  return undefined;
}

/** Reads and checks the split that a stage of the task proposed. */
export function readSplitProposal(store: SplitFiles, taskId: string): SplitProposalRead {
  const raw = store.readTaskFile(taskId, SPLIT_FILE) ?? '';
  if (raw.trim() === '') {
    return { kind: 'none' };
  }

  const parsed = parseJson(SplitProposalSchema, raw);

  const problem = parsed.ok
    ? (briefProblem(store, taskId, parsed.value) ?? dependencyProblem(store, taskId, parsed.value))
    : parsed.reason;

  if (!parsed.ok || problem !== undefined) {
    return { kind: 'invalid', reason: `${SPLIT_FILE} is invalid: ${problem}` };
  }

  return { kind: 'ok', split: parsed.value };
}
