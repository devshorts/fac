import YAML from 'yaml';

/** The folders that specs put scope files in. No production file may name one (architecture.spec.ts). */
export const SCOPE_FOLDERS = {
  outer: 'services',
  inner: 'services/billing',
  sibling: 'services/mail',
  unrelated: 'libs/money',
} as const;

export interface ScopeFixtureInput {
  checks?: readonly string[];
  /** Content by path relative to the scope folder. */
  docs?: Readonly<Record<string, string>>;
}

/** Builders for scope files, by path relative to the repo root, as TempRepo.commitIn takes them. */
export const ScopeFixture = {
  /** A scope file that sets both keys, and its context files. */
  files(folder: string, { checks = [], docs = {} }: ScopeFixtureInput = {}): Record<string, string> {
    const contextFiles = Object.entries(docs).map(([name, content]) => [`${folder}/${name}`, content] as const);

    return {
      ...ScopeFixture.rawFile(folder, YAML.stringify({ checks, context: Object.keys(docs) })),
      ...Object.fromEntries(contextFiles),
    };
  },

  rawFile(folder: string, yaml: string): Record<string, string> {
    return { [`${folder}/.factory/scope.yaml`]: yaml };
  },
};
