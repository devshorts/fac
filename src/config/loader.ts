import fs from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

type ZodIssue = z.core.$ZodIssue;
type IssueContext = (raw: unknown, path: readonly PropertyKey[]) => string | undefined;

import type { FactoryPaths } from '../paths/factory-paths.js';

import { FactoryError } from '../engine/errors.js';
import { issuePath } from './parsing/zod-issues.js';
import { stagePersonaProblems } from './personas/stage-persona-checks.js';
import {
  type FactoryConfig,
  isApplyOnboardingStage,
  isTrialChecksStage,
  type Persona,
  PersonaSchema,
  type Workflow,
  WorkflowSchema,
} from './schema.js';
import { type PathRules, PathRulesSchema } from './stages/path-rules.js';

export interface ConfigIssue {
  /** Path relative to the repo root; absolute for a file outside it. */
  file: string;
  /** Dotted path inside the file; empty for whole-file problems. */
  path: string;
  message: string;
}

export class FactoryConfigError extends FactoryError {
  constructor(
    readonly issues: readonly ConfigIssue[],
    heading = 'Invalid factory config'
  ) {
    super(formatIssues(issues, heading));
  }
}

function formatIssues(issues: readonly ConfigIssue[], heading: string): string {
  const noun = issues.length === 1 ? 'problem' : 'problems';

  const lines = issues.map(issue => {
    const location = issue.path === '' ? issue.file : `${issue.file} ${issue.path}`;

    return `  ${location}: ${issue.message}`;
  });

  return [`${heading} (${issues.length} ${noun}):`, ...lines].join('\n');
}

const PERSONA_FILE = /\.yaml$/;
const LOCAL_NOTE_FILE = /\.local\.md$/;
const CONTEXT_FILE = /\.md$/;
/** context/README.md explains the folder to humans and is not given to personas. */
const CONTEXT_README = 'README.md';

export function loadFactoryConfig(paths: FactoryPaths): FactoryConfig {
  if (!fs.existsSync(paths.workflowFile)) {
    throw new FactoryError(`No ${relativeFile(paths, paths.workflowFile)} here; run \`fac init\``);
  }
  const issues: ConfigIssue[] = [];

  const workflow = loadWorkflow(paths, issues);
  const personas = loadPersonas(paths, issues);
  if (workflow !== undefined) {
    checkStagePersonas({ paths, workflow, personas }, issues);
    checkReservedActions(paths, workflow, issues);
  }

  if (workflow === undefined || issues.length > 0) {
    throw new FactoryConfigError(issues);
  }

  return {
    workflow,
    personas,
    contextDocs: loadContextDocs(paths.contextDir),
    localNotes: loadLocalNotes(paths.personasDir),
  };
}

function loadWorkflow(paths: FactoryPaths, issues: ConfigIssue[]): Workflow | undefined {
  return parseYamlFile(
    { root: paths.repoRoot, file: paths.workflowFile, schema: WorkflowSchema, issueContext: stageIssueContext },
    issues
  );
}

function loadPersonas(paths: FactoryPaths, issues: ConfigIssue[]): Map<string, Persona> {
  const personas = new Map<string, Persona>();

  for (const fileName of listFiles(paths.personasDir, PERSONA_FILE)) {
    const file = path.join(paths.personasDir, fileName);
    const persona = parseYamlFile({ root: paths.repoRoot, file, schema: PersonaSchema }, issues);
    if (persona === undefined) {
      continue;
    }

    const stem = fileName.replace(PERSONA_FILE, '');
    if (persona.name !== stem) {
      issues.push({
        file: relativeFile(paths, file),
        path: 'name',
        message: `name "${persona.name}" must match the file name "${stem}"`,
      });

      continue;
    }
    personas.set(persona.name, persona);
  }

  return personas;
}

function checkStagePersonas(
  input: { paths: FactoryPaths; workflow: Workflow; personas: ReadonlyMap<string, Persona> },
  issues: ConfigIssue[]
): void {
  const { paths, workflow, personas } = input;
  const file = relativeFile(paths, paths.workflowFile);
  const personasDir = relativeFile(paths, paths.personasDir);

  workflow.stages.forEach((stage, index) => {
    const problems = stagePersonaProblems(stage, { personas, personasDir });

    issues.push(
      ...problems.map(problem => ({ file, path: `stages.${index}.${problem.path}`, message: problem.message }))
    );
  });
}

/** For paths under stages.<n>: `stage "<name>"` when raw.stages[n].name is a string. */
function stageIssueContext(raw: unknown, path: readonly PropertyKey[]): string | undefined {
  const [root, index] = path;
  if (root !== 'stages' || typeof index !== 'number') {
    return undefined;
  }
  const stages = (raw as { stages?: unknown } | null)?.stages;
  const stage: unknown = Array.isArray(stages) ? stages[index] : undefined;
  const name = (stage as { name?: unknown } | null | undefined)?.name;

  return typeof name === 'string' ? `stage "${name}"` : undefined;
}

/**
 * zod reports a value that fails every branch of a union as one `invalid_union` issue at the union's path, with
 * each branch's issues in `errors`. Report the issues of the branch the author most likely meant instead (see
 * intendedBranch), or keep the union issue when that is unclear.
 */
function unwrapUnionIssues(issue: ZodIssue): ZodIssue[] {
  if (issue.code !== 'invalid_union' || issue.errors.length === 0) {
    return [issue];
  }
  const branch = intendedBranch(issue.errors);
  if (branch === undefined) {
    return [issue];
  }

  return branch.map(inner => ({ ...inner, path: [...issue.path, ...inner.path] })).flatMap(unwrapUnionIssues);
}

/** The only branch that knows every key of the value, else the only branch with the fewest issues; undefined on a tie. */
function intendedBranch(branches: readonly ZodIssue[][]): ZodIssue[] | undefined {
  const fewest = Math.min(...branches.map(branch => branch.length));

  return (
    onlyMatch(branches, branch => !branch.some(isUnknownRootKey)) ??
    onlyMatch(branches, branch => branch.length === fewest)
  );
}

function onlyMatch<T>(values: readonly T[], matches: (value: T) => boolean): T | undefined {
  const matching = values.filter(matches);

  return matching.length === 1 ? matching[0] : undefined;
}

function isUnknownRootKey(issue: ZodIssue): boolean {
  return issue.code === 'unrecognized_keys' && issue.path.length === 0;
}

function checkReservedActions(paths: FactoryPaths, workflow: Workflow, issues: ConfigIssue[]): void {
  workflow.stages.forEach((stage, index) => {
    if (!isApplyOnboardingStage(stage) && !isTrialChecksStage(stage)) {
      return;
    }

    issues.push({
      file: relativeFile(paths, paths.workflowFile),
      path: `stages.${index}.action`,
      message: `${stage.action} runs only in the onboarding workflow; remove this stage`,
    });
  });
}

/** The validated document; undefined, with the problems added to `issues`, when it is invalid. */
export function parseYamlFile<T>(
  input: { root: string; file: string; schema: z.ZodType<T>; issueContext?: IssueContext },
  issues: ConfigIssue[]
): T | undefined {
  const { schema, issueContext } = input;
  const file = path.relative(input.root, input.file);

  return parseYamlText({ file, read: () => fs.readFileSync(input.file, 'utf8'), schema, issueContext }, issues);
}

/** `file` names the text in the problems added to `issues`. */
function parseYamlText<T>(
  input: { file: string; read: () => string; schema: z.ZodType<T>; issueContext?: IssueContext },
  issues: ConfigIssue[]
): T | undefined {
  const { file } = input;
  let raw: unknown;
  try {
    raw = parseYaml(input.read());
  } catch (error) {
    issues.push({ file, path: '', message: `invalid YAML: ${(error as Error).message}` });

    return undefined;
  }

  const result = input.schema.safeParse(raw);
  if (result.success) {
    return result.data;
  }

  for (const issue of result.error.issues.flatMap(unwrapUnionIssues)) {
    const context = input.issueContext?.(raw, issue.path);
    const message = context === undefined ? issue.message : `${issue.message} (${context})`;
    issues.push({ file, path: issuePath(issue.path), message });
  }

  return undefined;
}

/** Loose, because the file may come from a commit written for another version of fac. */
const PathRulesFileSchema = z.object({ pathRules: PathRulesSchema.optional() });

/** pathRules of the text of a factory.yaml, whatever else it holds. Throws FactoryConfigError, which names `file`. */
export function parsePathRules({ file, text }: { file: string; text: string }): PathRules | undefined {
  const issues: ConfigIssue[] = [];
  const parsed = parseYamlText({ file, read: () => text, schema: PathRulesFileSchema }, issues);
  if (parsed === undefined) {
    throw new FactoryConfigError(issues);
  }

  return parsed.pathRules;
}

function loadContextDocs(contextDir: string): Array<{ name: string; content: string }> {
  const names = listFiles(contextDir, CONTEXT_FILE).filter(name => name !== CONTEXT_README);

  return names.map(name => ({
    name,
    content: fs.readFileSync(path.join(contextDir, name), 'utf8'),
  }));
}

function loadLocalNotes(personasDir: string): Map<string, string> {
  const notes = new Map<string, string>();

  for (const fileName of listFiles(personasDir, LOCAL_NOTE_FILE)) {
    notes.set(fileName.replace(LOCAL_NOTE_FILE, ''), fs.readFileSync(path.join(personasDir, fileName), 'utf8'));
  }

  return notes;
}

function listFiles(dir: string, pattern: RegExp): string[] {
  if (!fs.existsSync(dir)) {
    return [];
  }

  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter(entry => entry.isFile() && pattern.test(entry.name))
    .map(entry => entry.name)
    .sort();
}

function relativeFile(paths: FactoryPaths, file: string): string {
  return path.relative(paths.repoRoot, file);
}
