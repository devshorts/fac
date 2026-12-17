import { isUtf8 } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

import { type ConfigIssue, FactoryConfigError, parseYamlFile } from './loader.js';

/** Relative to the scope folder. */
export const SCOPE_FILE = '.factory/scope.yaml';

export const CONTEXT_FILE_MAX_BYTES = 64 * 1024;

const ScopeFileSchema = z.strictObject({
  /** Shell commands, run at the root of the checkout with the FAC_* environment. */
  checks: z.array(z.string().trim().min(1)).default([]),
  /** Files given to every persona, relative to the scope folder; no absolute path, no `..` segment. */
  context: z.array(z.string().min(1).refine(isInsideFolder, 'must be a path inside the scope folder')).default([]),
});

export interface Scope {
  /** POSIX path relative to the repo root without a trailing slash, e.g. "a/b". Never ''. */
  folder: string;
  checks: readonly string[];
  /** name: path relative to the repo root. */
  contextDocs: ReadonlyArray<{ name: string; content: string }>;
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

/** Throws InvalidScopeError, also when a context file is missing, not UTF-8 or over CONTEXT_FILE_MAX_BYTES. */
export function loadScope(checkout: string, folder: string): Scope {
  const scopeFile = path.posix.join(folder, SCOPE_FILE);
  const issues: ConfigIssue[] = [];

  const parsed = parseYamlFile(
    { root: checkout, file: path.join(checkout, scopeFile), schema: ScopeFileSchema },
    issues
  );

  if (parsed === undefined) {
    throw new InvalidScopeError(issues, [scopeFile]);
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
  };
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
