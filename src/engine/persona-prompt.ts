import type { FactoryConfig } from '../config/schema.js';
import type { FactoryPaths } from '../paths/factory-paths.js';
import type { TaskStore } from '../tasks/task-store.js';
import type { BuiltPrompt, PromptInput } from './engine-contracts.js';

import { taskFamily } from '../tasks/task-family.js';
import { buildPrompt } from './prompt.js';

export interface PersonaPromptDeps {
  paths: FactoryPaths;
  config: FactoryConfig;
  store: Pick<TaskStore, 'list' | 'taskFileMtime'>;
}

/** buildPrompt for a task on disk: fills in its folder, its worktree, its family and which of the persona's reads exist. */
export function personaPrompt(
  { paths, config, store }: PersonaPromptDeps,
  input: Pick<PromptInput, 'env' | 'feedback' | 'gateFile' | 'persona' | 'sizeCap' | 'stage' | 'task'>
): BuiltPrompt {
  const { persona, task } = input;

  return buildPrompt({
    ...input,
    taskDir: paths.taskDir(task.id),
    worktree: paths.absolute(task.worktree),
    readsPresent: new Map(persona.reads.map(name => [name, store.taskFileMtime(task.id, name) !== undefined])),
    config,
    family: taskFamily(task, store.list()),
  });
}
