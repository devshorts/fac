import fs from 'node:fs';
import path from 'node:path';

import type { Workflow } from '../../../config/schema.js';
import type { DiffBases, GitService } from '../../../git/git-service.js';
import type { FactoryPaths } from '../../../paths/factory-paths.js';
import type { TaskState } from '../../../tasks/task-state.js';
import type { TaskStore } from '../../../tasks/task-store.js';

import {
  InvalidScopeError,
  loadScope,
  type Scope,
  SCOPE_FILE,
  type ScopeStepRules,
} from '../../../config/scopes/scope-file.js';
import { resolveRef } from '../../../git/resolve-ref.js';
import { FactoryError } from '../../errors.js';
import { taskScopeDiffBases } from './task-diff-bases.js';

export interface TaskScopesDeps {
  paths: FactoryPaths;
  workflow: Pick<Workflow, 'baseBranch' | 'plannedFilesIn'>;
  git: Pick<GitService, 'listFiles' | 'revParse' | 'worktreeChanges'>;
  store: Pick<TaskStore, 'readTaskFile'>;
  stepRules: ScopeStepRules;
}

export interface SkippedScope {
  folder: string;
  /** The scope file, relative to the repo root. */
  file: string;
  /** Its first problem, without the file name. */
  reason: string;
}

export interface TouchedScopes {
  /** Parents first. */
  scopes: readonly Scope[];
  /** Touched scopes with an invalid file that the task did not change; left out of `scopes`. */
  skipped: readonly SkippedScope[];
}

export const NO_SCOPES: TouchedScopes = { scopes: [], skipped: [] };

/** Works out which folders with a scope file a task touches. */
export class TaskScopes {
  constructor(private readonly deps: TaskScopesDeps) {}

  /**
   * `checkout` supplies the scope files; default: the task worktree. The changed files always come from the task
   * worktree. Throws FactoryConfigError when a touched scope is invalid because of a file that the task changed.
   */
  async touchedBy(task: TaskState, checkout: string = this.deps.paths.absolute(task.worktree)): Promise<TouchedScopes> {
    const folders = scopeFolders(this.deps.git, checkout);
    if (folders.length === 0) {
      return NO_SCOPES;
    }

    const changed = await this.changedPaths(task);
    const paths = changed.length > 0 ? changed : this.plannedPaths(task.id);
    const { stepRules } = this.deps;
    const loaded = touchedFolders(folders, paths).map(folder => loadOrSkip({ checkout, folder, changed, stepRules }));

    return {
      scopes: loaded.flatMap(({ scope }) => scope ?? []),
      skipped: loaded.flatMap(({ skipped }) => skipped ?? []),
    };
  }

  private async changedPaths(task: TaskState): Promise<string[]> {
    const worktree = this.deps.paths.absolute(task.worktree);
    if (!fs.existsSync(worktree)) {
      throw new FactoryError(
        `${task.id} has no worktree at ${task.worktree}, so fac cannot tell which scopes it touches`
      );
    }
    const { committed, uncommitted } = await this.deps.git.worktreeChanges(worktree, this.diffBases(task, worktree));

    return [...committed, ...uncommitted].map(file => file.path);
  }

  /** Only the bases that exist here: a repo can lack the remote branch or the local one. */
  private diffBases(task: TaskState, worktree: string): DiffBases {
    const { git, workflow } = this.deps;

    const branches = taskScopeDiffBases(task, workflow.baseBranch).filter(
      ref => ref !== task.baseRef && resolveRef(git, worktree, ref) !== undefined
    );

    return [task.baseRef, ...branches];
  }

  private plannedPaths(taskId: string): string[] {
    const { store, workflow } = this.deps;

    const text =
      workflow.plannedFilesIn === undefined ? undefined : store.readTaskFile(taskId, workflow.plannedFilesIn);

    return text === undefined ? [] : pathsNamedIn(text);
  }
}

/** Folders with a scope file in `checkout`. The root .factory/ is not a scope, and git still lists a deleted file. */
export function scopeFolders(git: Pick<GitService, 'listFiles'>, checkout: string): string[] {
  if (!fs.existsSync(checkout)) {
    return [];
  }

  return git
    .listFiles(checkout, `:(glob)**/${SCOPE_FILE}`)
    .filter(file => file !== SCOPE_FILE && fs.existsSync(path.join(checkout, file)))
    .map(file => file.slice(0, -`/${SCOPE_FILE}`.length));
}

/** Whether fac has to run `check-scopes`: to run a check, or to warn about a scope it skips. */
export function needScopeChecks({ scopes, skipped }: TouchedScopes): boolean {
  return skipped.length > 0 || scopes.some(scope => scope.checks.length > 0);
}

/** Folders that hold at least one of the paths, in code point order, which puts a parent before its children. */
export function touchedFolders(folders: readonly string[], paths: readonly string[]): string[] {
  return folders.filter(folder => paths.some(name => name.startsWith(`${folder}/`))).toSorted();
}

const BACKTICKED = /`([^`\n]+)`/g;
const BARE_WORD_BREAK = /[\s"'()[\]{}<>,;|*]+/;
const TRAILING_PUNCTUATION = /[.:!?]+$/;
const LINE_SUFFIX = /:\d+$/;
const HAS_EXTENSION = /\.[A-Za-z0-9]+$/;

/**
 * Paths of a markdown text: first the bare words whose last segment has an extension, then the words in backticks.
 * Leaves out URLs and drops a leading "./".
 */
export function pathsNamedIn(text: string): string[] {
  const bare = text
    .replace(BACKTICKED, ' ')
    .split(BARE_WORD_BREAK)
    .map(word => word.replace(TRAILING_PUNCTUATION, '').replace(LINE_SUFFIX, ''))
    .filter(word => HAS_EXTENSION.test(word));

  const backticked = [...text.matchAll(BACKTICKED)].flatMap(([, words = '']) => words.split(/\s+/));

  return [...bare, ...backticked]
    .filter(word => word !== '' && !word.includes('://'))
    .map(word => word.replace(/^\.\//, ''));
}

function loadOrSkip(input: {
  checkout: string;
  folder: string;
  changed: readonly string[];
  stepRules: ScopeStepRules;
}): { scope?: Scope; skipped?: SkippedScope } {
  const { checkout, folder, changed, stepRules } = input;
  try {
    return { scope: loadScope(checkout, folder, stepRules) };
  } catch (error) {
    if (!(error instanceof InvalidScopeError) || error.files.some(file => changed.includes(file))) {
      throw error;
    }

    return { skipped: { folder, file: `${folder}/${SCOPE_FILE}`, reason: firstProblem(error) } };
  }
}

function firstProblem({ issues }: InvalidScopeError): string {
  const [issue] = issues;
  if (issue === undefined) {
    return 'unknown problem';
  }

  return issue.path === '' ? issue.message : `${issue.path}: ${issue.message}`;
}
