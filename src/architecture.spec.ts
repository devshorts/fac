import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { packageDefaultsDir } from './config/init.js';
import { SCOPE_FOLDERS, SCOPE_HOOKS } from './testing/scope-fixture.js';
import { ShippedConfig } from './testing/shipped-config.js';

const ROOT = path.dirname(packageDefaultsDir());

/** Production sources under src/<dir>, by repo path. */
function sourcesOf(dir: string): { file: string; text: string }[] {
  return fs
    .readdirSync(path.join(ROOT, 'src', dir), { recursive: true, encoding: 'utf8' })
    .filter(name => /(?<!\.spec)\.tsx?$/.test(name))
    .map(name => path.join('src', dir, name))
    .map(file => ({ file, text: fs.readFileSync(path.join(ROOT, file), 'utf8') }));
}

function filesMatching(dir: string, pattern: RegExp): string[] {
  return sourcesOf(dir)
    .filter(({ file, text }) => !file.startsWith(path.join('src', 'testing')) && pattern.test(text))
    .map(({ file }) => file);
}

describe('reading diffs', () => {
  it('parses unified diffs in one adapter over a declared library', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };

    expect(manifest.dependencies).toHaveProperty('parse-git-diff');
    expect(filesMatching('', /from 'parse-git-diff'/)).toEqual(['src/git/unified-diff.ts']);
    expect(filesMatching('', /['"`/^]@@ /)).toEqual(['src/git/unified-diff.ts']);
  });

  it('keeps git and the change model free of the terminal UI', () => {
    expect([...filesMatching('git', /from '[^']*\/tui\//), ...filesMatching('views', /from '[^']*\/tui\//)]).toEqual(
      []
    );
  });

  it('runs git only through the git service', () => {
    expect(filesMatching('', /execFileSync\('git'/)).toEqual(['src/git/cli-git-service.ts']);
  });
});

describe('ticket sources', () => {
  it('names the Linear SDK in one module', () => {
    expect(filesMatching('', /'@linear\/sdk'/)).toEqual(['src/tickets/linear-ticket-source.ts']);
  });
});

describe('the layers', () => {
  it('keeps the engine and git below the views', () => {
    expect([
      ...filesMatching('engine', /from '[^']*\/views\//),
      ...filesMatching('git', /from '[^']*\/views\//),
    ]).toEqual([]);
  });

  it('keeps the gate panel free of the dashboard', () => {
    expect(sourcesOf('tui/gate-panel').length).toBeGreaterThan(0);
    expect(filesMatching('tui/gate-panel', /from '[^']*\/dashboard\//)).toEqual([]);
  });
});

describe('scopes', () => {
  it('names no folder that the specs use as a scope', () => {
    const literals = new RegExp(`['"\`](?:${Object.values(SCOPE_FOLDERS).join('|')})(?:/|['"\`])`);

    expect("loadScope(root, 'services')").toMatch(literals);
    expect(filesMatching('', literals)).toEqual([]);
  });

  it('names no hook point that the specs attach scope steps to', () => {
    const literals = new RegExp(`['"\`](?:${Object.values(SCOPE_HOOKS).join('|')})['"\`]`);

    expect("hookRuns('gatepost', scopes)").toMatch(literals);
    expect(filesMatching('', literals)).toEqual([]);
  });
});

describe('the gate panel', () => {
  it('names no stage or persona of the shipped config', () => {
    const { workflow, personas } = ShippedConfig.load();
    const names = [...workflow.stages.map(stage => stage.name), ...personas.keys()];
    const literals = new RegExp(`['"\`](?:${names.join('|')})['"\`]`);

    expect(names.length).toBeGreaterThan(0);
    expect(filesMatching('tui/gate-panel', literals)).toEqual([]);
  });
});

describe('the TUI', () => {
  /** Files with a word of their own that is also a shipped stage name: a link label. */
  const SAME_WORD = ['src/tui/task-view/task-view-model.ts'];

  it('names no stage, persona or task file of the shipped config', () => {
    const { workflow, personas } = ShippedConfig.load();
    const files = [...personas.values()].flatMap(persona => persona.writes);
    const names = [...workflow.stages.map(stage => stage.name), ...personas.keys(), ...files];
    const literals = new RegExp(`['"\`](?:${names.map(name => name.replaceAll('.', String.raw`\.`)).join('|')})['"\`]`);

    expect(files.length).toBeGreaterThan(0);
    expect(filesMatching('tui', literals).toSorted()).toEqual(SAME_WORD);
  });
});
