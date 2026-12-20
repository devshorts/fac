import { isUtf8 } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

import type { GitService } from '../../git/git-service.js';
import type { ConfiguredWorkflow, Persona, Workflow } from '../schema.js';

import { type ConfigIssue, FactoryConfigError, parseYamlFile } from '../loader.js';
import { isHookStage, personaEntries } from '../schema.js';

/** Relative to the scope folder. */
export const SCOPE_FILE = '.factory/scope.yaml';

export const CONTEXT_FILE_MAX_BYTES = 64 * 1024;

/** One step at a hook stage of the workflow: a shell command, or a run of one of the workflow's personas. */
const ScopeStepSchema = z.union([
  /** Runs at the root of the checkout with the FAC_* environment. */
  z.strictObject({ hook: z.string().min(1), run: z.string().trim().min(1) }),
  /** The persona's prompt gains the context docs of the scopes that name it. */
  z.strictObject({ hook: z.string().min(1), persona: z.string().min(1) }),
]);

export type ScopeStep = z.infer<typeof ScopeStepSchema>;

const ScopeStepsSchema = z.array(ScopeStepSchema).default([]);

const ScopeFileSchema = z.strictObject({
  /** Shell commands, run at the root of the checkout with the FAC_* environment. */
  checks: z.array(z.string().trim().min(1)).default([]),
  /** Files given to every persona, relative to the scope folder; no absolute path, no `..` segment. */
  context: z.array(z.string().min(1).refine(isInsideFolder, 'must be a path inside the scope folder')).default([]),
  steps: ScopeStepsSchema,
  /** Notes or a checklist for this folder's reviewer run; absent = no scope run. */
  review: z.string().trim().min(1).optional(),
});

/** Only the steps, so that a problem elsewhere in the file is left to the task that loads it. */
const ScopeStepsOnlySchema = z.looseObject({ steps: ScopeStepsSchema });

export interface Scope {
  /** POSIX path relative to the repo root without a trailing slash, e.g. "a/b". Never ''. */
  folder: string;
  checks: readonly string[];
  /** name: path relative to the repo root. */
  contextDocs: ReadonlyArray<{ name: string; content: string }>;
  steps: readonly ScopeStep[];
  /** From the scope file; absent = the scope adds no reviewer run. */
  review?: string;
}

/** What a scope step may name. */
export interface ScopeStepRules {
  /** Names of the workflow's hook stages. */
  hookPoints: ReadonlySet<string>;
  personas: ReadonlyMap<string, Pick<Persona, 'permissions'>>;
}

export function scopeStepRules({
  workflow,
  personas,
}: {
  workflow: Pick<Workflow, 'stages'>;
  personas: ScopeStepRules['personas'];
}): ScopeStepRules {
  return { hookPoints: new Set(workflow.stages.filter(isHookStage).map(stage => stage.name)), personas };
}

/** `file` names the scope file in the issues. */
export function stepReferenceIssues(file: string, steps: readonly ScopeStep[], rules: ScopeStepRules): ConfigIssue[] {
  return steps.flatMap((step, index) => {
    const hook = rules.hookPoints.has(step.hook)
      ? []
      : [{ file, path: `steps.${index}.hook`, message: undeclaredHookMessage(step.hook, rules.hookPoints) }];

    const persona = 'persona' in step ? personaProblem(step.persona, rules) : undefined;

    return persona === undefined ? hook : [...hook, { file, path: `steps.${index}.persona`, message: persona }];
  });
}

/** Leaves out a missing file and one whose steps do not parse: a task that loads it reports those. */
export function scopeStepConfigIssues(input: {
  checkout: string;
  folders: readonly string[];
  rules: ScopeStepRules;
}): ConfigIssue[] {
  const { checkout, folders, rules } = input;

  return folders.flatMap(folder => {
    const scopeFile = path.posix.join(folder, SCOPE_FILE);
    const file = path.join(checkout, scopeFile);

    const parsed = fs.existsSync(file)
      ? parseYamlFile({ root: checkout, file, schema: ScopeStepsOnlySchema }, [])
      : undefined;

    return parsed === undefined ? [] : stepReferenceIssues(scopeFile, parsed.steps, rules);
  });
}

/** Throws FactoryConfigError when a scope file in `checkout` has a step that `config` does not allow. */
export function assertScopeStepsDeclared(input: {
  git: Pick<GitService, 'listFiles'>;
  checkout: string;
  config: ConfiguredWorkflow;
}): void {
  const { git, checkout, config } = input;

  const issues = scopeStepConfigIssues({
    checkout,
    folders: scopeFolders(git, checkout),
    rules: scopeStepRules(config),
  });

  if (issues.length > 0) {
    throw new FactoryConfigError(issues, 'Invalid scope steps');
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

export class InvalidScopeError extends FactoryConfigError {
  constructor(
    issues: readonly ConfigIssue[],
    /** The scope file and the context files with a problem, relative to the repo root. */
    readonly files: readonly string[]
  ) {
    super(issues, 'Invalid scope file');
  }
}

/**
 * Throws InvalidScopeError, also when a context file is missing, not UTF-8 or over CONTEXT_FILE_MAX_BYTES, and when a
 * step names something `rules` do not allow.
 */
export function loadScope(checkout: string, folder: string, rules: ScopeStepRules): Scope {
  const scopeFile = path.posix.join(folder, SCOPE_FILE);
  const issues: ConfigIssue[] = [];

  const parsed = parseYamlFile(
    { root: checkout, file: path.join(checkout, scopeFile), schema: ScopeFileSchema },
    issues
  );

  if (parsed === undefined) {
    throw new InvalidScopeError(issues, [scopeFile]);
  }

  const stepIssues = stepReferenceIssues(scopeFile, parsed.steps, rules);
  if (stepIssues.length > 0) {
    throw new InvalidScopeError(stepIssues, [scopeFile]);
  }

  const docs = parsed.context.map((entry, index) => ({
    issuePath: `context.${index}`,
    ...readContextFile(checkout, path.posix.join(folder, entry)),
  }));

  const unreadable = docs.filter(doc => doc.content === undefined);
  if (unreadable.length > 0) {
    throw new InvalidScopeError(
      unreadable.map(doc => ({ file: scopeFile, path: doc.issuePath, message: `${doc.problem}: ${doc.name}` })),
      [scopeFile, ...unreadable.map(doc => doc.name)]
    );
  }

  return {
    folder,
    checks: parsed.checks,
    contextDocs: docs.flatMap(({ name, content }) => (content === undefined ? [] : [{ name, content }])),
    steps: parsed.steps,
    ...(parsed.review === undefined ? {} : { review: parsed.review }),
  };
}

/** When a scope has review notes and no stage entry has perScope, the error naming its scope file; else undefined. */
export function unreviewedScopeError(
  workflow: Pick<Workflow, 'stages'>,
  scopes: readonly Scope[]
): InvalidScopeError | undefined {
  if (workflow.stages.some(stage => personaEntries(stage).some(entry => entry.perScope !== undefined))) {
    return undefined;
  }

  const files = scopes
    .filter(scope => scope.review !== undefined)
    .map(scope => path.posix.join(scope.folder, SCOPE_FILE));

  if (files.length === 0) {
    return undefined;
  }

  const message =
    'review needs a persona entry with perScope in factory.yaml; add perScope: { writes: [review.md] } to the reviewer';

  return new InvalidScopeError(
    files.map(file => ({ file, path: 'review', message })),
    files
  );
}

function undeclaredHookMessage(hook: string, declared: ReadonlySet<string>): string {
  const names = declared.size === 0 ? 'it declares none' : `declared: ${[...declared].join(', ')}`;

  return `hook point "${hook}" is not declared in the workflow; ${names}`;
}

function personaProblem(name: string, { personas }: ScopeStepRules): string | undefined {
  const persona = personas.get(name);
  if (persona === undefined) {
    return `unknown persona "${name}"`;
  }

  return persona.permissions === 'full'
    ? `persona "${name}" has permissions: full; scope steps share the worktree`
    : undefined;
}

type ContextFileRead =
  { name: string; content: string; problem?: never } | { name: string; content?: never; problem: string };

/** name: relative to the root of the checkout. */
function readContextFile(checkout: string, name: string): ContextFileRead {
  const file = path.join(checkout, name);
  const stats = fs.statSync(file, { throwIfNoEntry: false });
  if (stats?.isFile() !== true) {
    return { name, problem: 'no such file' };
  }
  if (stats.size > CONTEXT_FILE_MAX_BYTES) {
    return { name, problem: `over ${CONTEXT_FILE_MAX_BYTES / 1024} KiB` };
  }

  const bytes = fs.readFileSync(file);

  return isUtf8(bytes) ? { name, content: bytes.toString('utf8') } : { name, problem: 'not UTF-8 text' };
}

function isInsideFolder(entry: string): boolean {
  return !path.posix.isAbsolute(entry) && !entry.split('/').includes('..');
}
