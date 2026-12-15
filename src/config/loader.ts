import fs from 'node:fs';
import path from 'node:path';

import { parse as parseYaml } from 'yaml';
import type { z } from 'zod';

import { FactoryError } from '../engine/errors.js';
import type { FactoryPaths } from '../paths/factory-paths.js';
import {
  type FactoryConfig,
  type Persona,
  PersonaSchema,
  type Workflow,
  WorkflowSchema,
  isPersonaStage,
} from './schema.js';

export interface ConfigIssue {
  /** Path relative to the repo root. */
  file: string;
  /** Dotted path inside the file; empty for whole-file problems. */
  path: string;
  message: string;
}

export class FactoryConfigError extends FactoryError {
  constructor(readonly issues: readonly ConfigIssue[]) {
    super(formatIssues(issues));
  }
}

function formatIssues(issues: readonly ConfigIssue[]): string {
  const noun = issues.length === 1 ? 'problem' : 'problems';
  const lines = issues.map((issue) => {
    const location = issue.path === '' ? issue.file : `${issue.file} ${issue.path}`;
    return `  ${location}: ${issue.message}`;
  });
  return [`Invalid factory config (${issues.length} ${noun}):`, ...lines].join('\n');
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
  return parseFile({ paths, file: paths.workflowFile, schema: WorkflowSchema }, issues);
}

function loadPersonas(paths: FactoryPaths, issues: ConfigIssue[]): Map<string, Persona> {
  const personas = new Map<string, Persona>();
  for (const fileName of listFiles(paths.personasDir, PERSONA_FILE)) {
    const file = path.join(paths.personasDir, fileName);
    const persona = parseFile({ paths, file, schema: PersonaSchema }, issues);
    if (persona === undefined) continue;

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
  issues: ConfigIssue[],
): void {
  const { paths, workflow, personas } = input;
  workflow.stages.forEach((stage, index) => {
    if (!isPersonaStage(stage) || personas.has(stage.persona)) return;
    issues.push({
      file: relativeFile(paths, paths.workflowFile),
      path: `stages.${index}.persona`,
      message: `unknown persona "${stage.persona}" (no ${relativeFile(paths, path.join(paths.personasDir, `${stage.persona}.yaml`))})`,
    });
  });
}

function parseFile<T>(
  input: { paths: FactoryPaths; file: string; schema: z.ZodType<T> },
  issues: ConfigIssue[],
): T | undefined {
  const file = relativeFile(input.paths, input.file);
  let raw: unknown;
  try {
    raw = parseYaml(fs.readFileSync(input.file, 'utf8'));
  } catch (error) {
    issues.push({ file, path: '', message: `invalid YAML: ${(error as Error).message}` });
    return undefined;
  }

  const result = input.schema.safeParse(raw);
  if (result.success) return result.data;
  for (const issue of result.error.issues) {
    issues.push({ file, path: issue.path.map(String).join('.'), message: issue.message });
  }
  return undefined;
}

function loadContextDocs(contextDir: string): Array<{ name: string; content: string }> {
  const names = listFiles(contextDir, CONTEXT_FILE).filter((name) => name !== CONTEXT_README);
  return names.map((name) => ({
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
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && pattern.test(entry.name))
    .map((entry) => entry.name)
    .sort();
}

function relativeFile(paths: FactoryPaths, file: string): string {
  return path.relative(paths.repoRoot, file);
}
