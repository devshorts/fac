import YAML from 'yaml';

import type { ScopeStep } from '../config/scopes/scope-file.js';

/** The folders that specs put scope files in. No production file may name one (architecture.spec.ts). */
export const SCOPE_FOLDERS = {
  outer: 'services',
  inner: 'services/billing',
  sibling: 'services/mail',
  unrelated: 'libs/money',
} as const;

/** The hook stages that specs attach scope steps to. No production file may name one (architecture.spec.ts). */
export const SCOPE_HOOKS = {
  early: 'checkpoint',
  late: 'gatepost',
} as const;

export interface ScopeFixtureInput {
  checks?: readonly string[];
  /** Content by path relative to the scope folder. */
  docs?: Readonly<Record<string, string>>;
  steps?: readonly ScopeStep[];
  review?: string;
}

/** Builders for scope files, by path relative to the repo root, as TempRepo.commitIn takes them. */
export const ScopeFixture = {
  /** A scope file that sets checks and context, steps and review when given, and its context files. */
  files(folder: string, { checks = [], docs = {}, steps, review }: ScopeFixtureInput = {}): Record<string, string> {
    const contextFiles = Object.entries(docs).map(([name, content]) => [`${folder}/${name}`, content] as const);

    const keys = {
      checks,
      context: Object.keys(docs),
      ...(steps === undefined ? {} : { steps }),
      ...(review === undefined ? {} : { review }),
    };

    return {
      ...ScopeFixture.rawFile(folder, YAML.stringify(keys)),
      ...Object.fromEntries(contextFiles),
    };
  },

  rawFile(folder: string, yaml: string): Record<string, string> {
    return { [`${folder}/.factory/scope.yaml`]: yaml };
  },
};
