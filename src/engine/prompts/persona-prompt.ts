import type { FactoryConfig } from '../../config/schema.js';
import type { Scope } from '../../config/scopes/scope-file.js';
import type { FactoryPaths } from '../../paths/factory-paths.js';
import type { TaskStore } from '../../tasks/task-store.js';
import type { BuiltPrompt, PromptInput } from '../engine-contracts.js';

import { taskFamily } from '../../tasks/task-family.js';
import { buildPrompt } from './prompt.js';

export interface PersonaPromptDeps {
  paths: FactoryPaths;
  config: FactoryConfig;
  store: Pick<TaskStore, 'list' | 'taskFileMtime'>;
}

/**
 * buildPrompt for a task on disk: fills in its folder, its worktree, its family, which of the persona's reads exist and
 * the docs of its scopes.
 */
export function personaPrompt(
  { paths, config, store }: PersonaPromptDeps,
  {
    scopes = [],
    ...input
  }: Pick<PromptInput, 'env' | 'feedback' | 'gateFile' | 'persona' | 'scopeReview' | 'sizeCap' | 'stage' | 'task'> & {
    /** Their docs follow the repo's own, in this order. */
    scopes?: readonly Scope[];
  }
): BuiltPrompt {
  const { persona, task } = input;
  const contextDocs = [...config.contextDocs, ...scopes.flatMap(scope => scope.contextDocs)];

  return buildPrompt({
    ...input,
    taskDir: paths.taskDir(task.id),
    worktree: paths.absolute(task.worktree),
    readsPresent: new Map(persona.reads.map(name => [name, store.taskFileMtime(task.id, name) !== undefined])),
    config: { ...config, contextDocs },
    family: taskFamily(task, store.list()),
  });
}
