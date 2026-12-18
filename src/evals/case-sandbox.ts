import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';

import { ThrowawayRepo } from '../git/throwaway-repo.js';
import { FactoryPaths } from '../paths/factory-paths.js';
import { type TaskState, TaskStateSchema } from '../tasks/task-state.js';

const TASK_ID = 'T-001';
const BRANCH = `factory/${TASK_ID}`;
const WORKTREE = `.factory/worktrees/${TASK_ID}`;

/** The `vars` of a promptfoo test that fac runs. */
export const CaseVarsSchema = z.object({
  /** Folder of the case, relative to the promptfoo config. */
  case: z.string().min(1),
  persona: z.string().min(1),
  /** Full sha, reachable from a branch, so that a fresh clone has it. */
  base: z.string().regex(/^[0-9a-f]{40}$/, 'must be a full commit sha'),
  /** Replace workflow vars of the same name. */
  factoryVars: z.record(z.string(), z.string()).default({}),
  /** Shell command to run in the worktree once the persona is done and the hidden files are in place. */
  verify: z.string().min(1).optional(),
});
export type CaseVars = z.infer<typeof CaseVarsSchema>;

export interface SandboxInput {
  /** Repository that has the base commit. */
  readonly repoRoot: string;
  /** Absolute folder of the case. */
  readonly caseDir: string;
  readonly base: string;
  readonly stage: string;
  readonly env: NodeJS.ProcessEnv;
}

async function exists(file: string): Promise<boolean> {
  return fs.access(file).then(
    () => true,
    () => false
  );
}

async function copyIfPresent(from: string, to: string): Promise<void> {
  if (await exists(from)) {
    await fs.cp(from, to, { recursive: true });
  }
}

/** Content of every file below a folder, by relative path. */
async function readTree(root: string): Promise<Map<string, string>> {
  const entries = await fs.readdir(root, { recursive: true, withFileTypes: true });
  const files = entries.filter(entry => entry.isFile()).map(entry => path.join(entry.parentPath, entry.name));

  return new Map(
    await Promise.all(
      files.sort().map(async file => [path.relative(root, file), await fs.readFile(file, 'utf8')] as const)
    )
  );
}

/**
 * A temporary factory root with one task in it, laid out as fac lays it out. A case folder may hold `task/` (the
 * task's files), `change.patch` (committed on the base) and `hidden/` (files the persona never sees).
 */
export class CaseSandbox {
  get taskDir(): string {
    return this.paths.taskDir(this.task.id);
  }

  get worktree(): string {
    return this.paths.absolute(this.task.worktree);
  }

  private constructor(
    private readonly caseDir: string,
    readonly paths: FactoryPaths,
    readonly task: TaskState,
    /** The task's files when the persona starts. */
    readonly supplied: ReadonlyMap<string, string>,
    /** HEAD when the persona starts. */
    readonly startCommit: string
  ) {}

  static async create({ repoRoot, caseDir, base, stage, env }: SandboxInput): Promise<CaseSandbox> {
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'fac-eval-')));
    const paths = new FactoryPaths(root);
    const taskDir = paths.taskDir(TASK_ID);

    try {
      const dir = paths.absolute(WORKTREE);
      const repo = await ThrowawayRepo.create({ dir, source: repoRoot, commit: base, branch: BRANCH, env });
      const patch = path.join(caseDir, 'change.patch');
      if (await exists(patch)) {
        await repo.commitPatch(patch, 'Implement the task');
      }
      await fs.mkdir(taskDir, { recursive: true });
      await copyIfPresent(path.join(caseDir, 'task'), taskDir);
      const supplied = await readTree(taskDir);
      const at = new Date(0).toISOString();

      const task = TaskStateSchema.parse({
        id: TASK_ID,
        // The description of a case gives its answer away, so the title comes from the brief.
        title: /^#\s+(.+)$/m.exec(supplied.get('brief.md') ?? '')?.[1] ?? 'Untitled task',
        branch: BRANCH,
        worktree: WORKTREE,
        baseRef: base,
        stage,
        status: 'running',
        createdAt: at,
        updatedAt: at,
      });

      return new CaseSandbox(caseDir, paths, task, supplied, await repo.head());
    } catch (error) {
      await fs.rm(root, { recursive: true, force: true });
      throw error;
    }
  }

  async dispose(): Promise<void> {
    await fs.rm(this.paths.repoRoot, { recursive: true, force: true, maxRetries: 3 });
  }

  async revealHiddenFiles(): Promise<void> {
    await copyIfPresent(path.join(this.caseDir, 'hidden'), this.worktree);
  }

  /** The task's files that the persona added or changed. */
  async writtenFiles(): Promise<[name: string, content: string][]> {
    return [...(await readTree(this.taskDir))].filter(([name, content]) => this.supplied.get(name) !== content);
  }
}
