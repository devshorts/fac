import { z } from 'zod';

import { TaskSizeSchema } from '../config/schema.js';
import { KEBAB_CASE } from './gate-questions.js';
import { TaskIdSchema } from './task-state.js';

/** Task-folder file in which a stage with proposesSplit proposes to split its task. */
export const SPLIT_FILE = 'split.json';

export const SplitEntrySchema = z.strictObject({
  key: z.string().regex(KEBAB_CASE, 'key must be kebab-case, e.g. "session-store"'),
  title: z
    .string()
    .trim()
    .min(1)
    .regex(/^[^\r\n]+$/, 'title must be one line'),
  /** Markdown file directly in the task folder; its text becomes the brief, without a title heading. */
  briefFile: z.string().regex(/^[A-Za-z0-9][\w.-]*\.md$/, 'briefFile must be a .md file name'),
  /** Keys of other entries, or ids of existing tasks (T-NNN). */
  dependsOn: z.array(z.string().min(1)).default([]),
  /** Absent: the new task is sized at intake. */
  size: TaskSizeSchema.optional(),
});
export type SplitEntry = z.infer<typeof SplitEntrySchema>;

export interface SplitProposal {
  /** In queue order. */
  tasks: SplitEntry[];
}

function entriesByKey(tasks: readonly SplitEntry[]): Map<string, SplitEntry> {
  return new Map(tasks.map(entry => [entry.key, entry]));
}

/** The keys along the first cycle, its start repeated at the end; undefined when there is none. */
function findCycle(tasks: readonly SplitEntry[]): string[] | undefined {
  const byKey = entriesByKey(tasks);
  const cleared = new Set<string>();

  const walk = (key: string, path: readonly string[]): string[] | undefined => {
    const start = path.indexOf(key);
    if (start !== -1) {
      return [...path.slice(start), key];
    }
    if (cleared.has(key)) {
      return undefined;
    }

    for (const next of byKey.get(key)?.dependsOn ?? []) {
      const cycle = walk(next, [...path, key]);
      if (cycle !== undefined) {
        return cycle;
      }
    }
    cleared.add(key);

    return undefined;
  };

  for (const { key } of tasks) {
    const cycle = walk(key, []);
    if (cycle !== undefined) {
      return cycle;
    }
  }

  return undefined;
}

function checkUniqueKeys({ tasks }: SplitProposal, ctx: z.RefinementCtx): void {
  const seen = new Set<string>();

  tasks.forEach(({ key }, index) => {
    if (seen.has(key)) {
      const message = `keys must be unique; "${key}" appears twice`;
      ctx.addIssue({ code: 'custom', path: ['tasks', index, 'key'], message });
    }
    seen.add(key);
  });
}

function dependencyProblem(dependency: string, key: string, keys: ReadonlySet<string>): string | undefined {
  if (dependency === key) {
    return `"${key}" cannot depend on itself`;
  }

  return keys.has(dependency) || TaskIdSchema.safeParse(dependency).success
    ? undefined
    : `"${dependency}" is neither the key of another entry nor a task id`;
}

function checkDependencyNames({ tasks }: SplitProposal, ctx: z.RefinementCtx): void {
  const keys = new Set(tasks.map(({ key }) => key));

  tasks.forEach(({ key, dependsOn }, index) => {
    dependsOn.forEach((dependency, at) => {
      const message = dependencyProblem(dependency, key, keys);
      if (message !== undefined) {
        ctx.addIssue({ code: 'custom', path: ['tasks', index, 'dependsOn', at], message });
      }
    });
  });
}

function checkNoCycle({ tasks }: SplitProposal, ctx: z.RefinementCtx): void {
  const cycle = findCycle(tasks);
  if (cycle !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['tasks'],
      message: `the dependencies form a cycle: ${cycle.join(' -> ')}`,
    });
  }
}

export const SplitProposalSchema: z.ZodType<SplitProposal> = z
  .strictObject({ tasks: z.array(SplitEntrySchema).min(2, 'a split needs at least two tasks') })
  .superRefine(checkUniqueKeys)
  .superRefine(checkDependencyNames)
  .superRefine(checkNoCycle);

/** Each entry after the entries it depends on; otherwise file order. */
export function creationOrder({ tasks }: SplitProposal): SplitEntry[] {
  const byKey = entriesByKey(tasks);
  const ordered = new Set<SplitEntry>();

  const add = (entry: SplitEntry): void => {
    if (ordered.has(entry)) {
      return;
    }

    for (const dependency of entry.dependsOn) {
      const needed = byKey.get(dependency);
      if (needed !== undefined) {
        add(needed);
      }
    }
    ordered.add(entry);
  };

  tasks.forEach(add);

  return [...ordered];
}

/** The gate note of a task that waits with the split; a person reads it before choosing. */
export function splitGateNote(taskId: string, { tasks }: SplitProposal): string {
  const titles = tasks.map(({ title }) => title).join(', ');

  return `Proposes ${tasks.length} tasks: ${titles}. fac split ${taskId} creates them; approving builds the task whole`;
}

/** The SplitProposal contract as TypeScript, embedded verbatim in persona prompts. */
export const SPLIT_CONTRACT = `interface SplitProposal {
  tasks: Array<{            // at least 2, in the order they should run
    key: string;            // kebab-case, unique in this file, e.g. "session-store"
    title: string;          // the new task's title, one line
    briefFile: string;      // a .md file you write in the task folder; its text becomes the new task's
                            // brief, so it must make sense on its own; leave out a title heading
    dependsOn?: string[];   // what must be done first: keys of other entries, or ids of existing tasks
                            // (T-NNN); no entry may wait for itself, directly or through others
    size?: 'small' | 'medium' | 'large';  // absent: fac sizes the new task itself
  }>;
}`;

/** A valid example; the prompt shows it as JSON. */
export const SPLIT_EXAMPLE: SplitProposal = {
  tasks: [
    {
      key: 'session-store',
      title: 'Store sessions in Redis',
      briefFile: 'split-session-store.md',
      dependsOn: [],
      size: 'medium',
    },
    {
      key: 'session-list',
      title: 'Show the open sessions',
      briefFile: 'split-session-list.md',
      dependsOn: ['session-store'],
    },
  ],
};
