import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { packageDefaultsDir } from '../config/init.js';
import { FactoryConfigError } from '../config/loader.js';
import { FactoryError } from '../engine/errors.js';
import { inkKey } from '../testing/ink-key.js';
import { KeybindingsFileFixture } from '../testing/keybindings-file-fixture.js';
import { DEFAULT_KEY_BINDINGS, type KeyBindingSet } from './key-binding-set.js';
import { KEY_BINDINGS, TEXT_SCOPE_TARGETS, type TextKeyScope } from './key-bindings.js';
import { KEY_SCOPES } from './key-scopes.js';
import { KEY_MODIFIERS, NAMED_KEYS } from './key-spec.js';
import { KeybindingsFile } from './keybindings-file.js';

const TEXT_SCOPES = Object.entries(TEXT_SCOPE_TARGETS) as [TextKeyScope, string][];

const fixtures: KeybindingsFileFixture[] = [];

function missing(): KeybindingsFileFixture {
  const fixture = KeybindingsFileFixture.missing();
  fixtures.push(fixture);

  return fixture;
}

function withYaml(yaml: string): KeybindingsFileFixture {
  const fixture = KeybindingsFileFixture.with(yaml);
  fixtures.push(fixture);

  return fixture;
}

afterEach(() => {
  fixtures.splice(0).forEach(fixture => {
    fixture.dispose();
  });
});

function keysOf(set: KeyBindingSet): string[] {
  return KEY_SCOPES.flatMap(scope =>
    set.inScope(scope).map(({ row }) => `${scope}.${row.action} ${set.keyText(row.action, scope)}`)
  );
}

function errorOf(fixture: KeybindingsFileFixture): string {
  try {
    fixture.keybindings.load();
  } catch (error) {
    if (error instanceof FactoryConfigError) {
      return error.message;
    }
    throw error;
  }

  throw new Error('The file loaded');
}

/** The problem lines of the error, without the file that starts each one. */
function problemsOf(yaml: string): string[] {
  const fixture = withYaml(yaml);

  return errorOf(fixture)
    .split('\n')
    .slice(1)
    .map(line => {
      expect(line.startsWith(`  ${fixture.file} `)).toBe(true);

      return line.slice(fixture.file.length + 3);
    });
}

describe('KeybindingsFile.load', () => {
  it('merges the file over the defaults', () => {
    const keys = withYaml('dashboard:\n  approve: [g, ctrl+g]\n  graph: [G]\n  reply-editor: []\n').keybindings.load();

    expect(keys.resolve('g', inkKey(), 'dashboard')).toBe('approve');
    expect(keys.resolve('g', inkKey({ ctrl: true }), 'dashboard')).toBe('approve');
    expect(keys.resolve('a', inkKey(), 'dashboard')).toBeUndefined();
    expect(keys.resolve('R', inkKey({ shift: true }), 'dashboard')).toBeUndefined();
    expect(keys.resolve('a', inkKey(), 'tabs')).toBe('approve');
    expect(keys.resolve('r', inkKey(), 'dashboard')).toBe('reply');
  });

  it('carries its path once it sets an action', () => {
    const fixture = withYaml('dashboard:\n  approve: [g]\n  graph: []\n');

    expect(fixture.keybindings.load().customKeysFile).toBe(fixture.file);
  });

  it('reads a digit as its character', () => {
    expect(withYaml('dashboard: {approve: [7]}').keybindings.load().resolve('7', inkKey(), 'dashboard')).toBe(
      'approve'
    );
  });

  it('gives the defaults when the file is missing', () => {
    const fixture = missing();

    expect(fixture.keybindings.exists()).toBe(false);
    expect(fixture.keybindings.load()).toBe(DEFAULT_KEY_BINDINGS);
  });

  it.each(['', '# only a comment\n', 'dashboard:\n', 'dashboard: {}\n'])('gives the defaults for %j', yaml => {
    const keys = withYaml(yaml).keybindings.load();

    expect(keysOf(keys)).toEqual(keysOf(DEFAULT_KEY_BINDINGS));
    expect(keys.customKeysFile).toBeUndefined();
  });

  it('remaps the document list of the task view as context', () => {
    const keys = withYaml('context: {nav-right: [e]}').keybindings.load();

    expect(keys.resolve('e', inkKey(), 'context')).toBe('nav-right');
    expect(keys.resolve('l', inkKey(), 'context')).toBeUndefined();
  });

  it('skips a context that fac no longer has', () => {
    const keys = withYaml('new-task-choice:\n  form-pick: [enter]\ndashboard:\n  graph: [G]\n').keybindings.load();

    expect(keys.resolve('G', inkKey({ shift: true }), 'dashboard')).toBe('graph');
  });

  it('allows a modified character in a text context', () => {
    const keys = withYaml('input: {nav-up: [ctrl+k]}\nprompt: {up: [alt+space]}').keybindings.load();

    expect(keys.resolve('k', inkKey({ ctrl: true }), 'input')).toBe('nav-up');
    expect(keys.resolve(' ', inkKey({ meta: true }), 'prompt')).toBe('up');
  });

  it('remaps the list of changed files without touching the list of task documents', () => {
    const keys = withYaml('files: {nav-right: [z]}\ndiff: {next-hunk: [n]}').keybindings.load();

    expect(keys.resolve('z', inkKey(), 'files')).toBe('nav-right');
    expect(keys.resolve('n', inkKey(), 'diff')).toBe('next-hunk');
    expect(keys.resolve('z', inkKey(), 'context')).toBeUndefined();
    expect(keys.resolve('l', inkKey(), 'context')).toBe('nav-right');
  });

  it.each(TEXT_SCOPES)('keeps letters as text in %s', (scope, target) => {
    const action = DEFAULT_KEY_BINDINGS.inScope(scope)[0]?.row.action;

    expect(problemsOf(`${scope}: {${action}: [k]}`)).toEqual([
      `${scope}.${action}[0]: "k" is text in ${target}; add ctrl or alt`,
    ]);
  });

  it.each([
    {
      name: 'an unknown context',
      yaml: 'dashbord: {approve: [g]}',
      problem:
        'dashbord: unknown context; valid contexts: dashboard, prompt, prompt-lost, gate, gate-input, gate-confirm, gate-talk, gate-tab, gate-tab-prompt, tabs, overview, text, context, reader, timing, files, diff, files-input, input, confirm, help, graph, decisions, stage-pick, new-task-text, control, control-ended',
    },
    {
      name: 'an unknown action',
      yaml: 'confirm: {aprove: [g]}',
      problem: 'confirm.aprove: unknown action in confirm; valid actions: confirm-yes, confirm-no, nav-up, nav-down',
    },
    {
      name: 'a malformed spec',
      yaml: 'dashboard: {reply: [r, foo]}',
      problem:
        'dashboard.reply[1]: unknown key "foo"; valid keys: up, down, left, right, enter, esc, tab, space, backspace, delete, home, end, pageup, pagedown, or one printable character; valid modifiers: ctrl, alt, shift, meta',
    },
    {
      name: 'a spec that is not text',
      yaml: 'dashboard: {approve: [true]}',
      problem: 'dashboard.approve[0]: expected a key spec string',
    },
    {
      name: 'a number with two digits',
      yaml: 'dashboard: {approve: [12]}',
      problem: 'dashboard.approve[0]: expected a key spec string',
    },
    {
      name: 'two actions on one key',
      yaml: 'dashboard: {approve: [g]}',
      problem: 'dashboard: g is bound to both approve and graph',
    },
    {
      name: 'help-close',
      yaml: 'help: {help-close: [x]}',
      problem: 'help.help-close: not remappable; any other key closes the help',
    },
    {
      name: 'space in input',
      yaml: 'input: {nav-up: [space]}',
      problem: 'input.nav-up[0]: "space" is text in the message input; add ctrl or alt',
    },
  ])('rejects $name', ({ yaml, problem }) => {
    expect(problemsOf(yaml)).toEqual([problem]);
  });

  it.each([
    { yaml: '[a, b]', location: ': ' },
    { yaml: 'dashboard: g', location: ' dashboard: ' },
    { yaml: 'dashboard: {approve: g}', location: ' dashboard.approve: ' },
  ])('rejects the shape of "$yaml" at its path', ({ yaml, location }) => {
    const fixture = withYaml(yaml);

    expect(errorOf(fixture)).toContain(
      `Invalid keybindings (1 problem):\n  ${fixture.file}${location}Invalid input: expected`
    );
  });

  it('lists every problem, conflicts last', () => {
    const fixture = withYaml(
      'dashbord: {}\ndashboard:\n  approve: [g]\n  aprove: [x]\n  reply: [r, foo]\ntabs: {talk: [null]}\n'
    );

    const lines = errorOf(fixture).split('\n');

    expect(lines[0]).toBe('Invalid keybindings (5 problems):');

    expect(lines.slice(1).map(line => line.slice(fixture.file.length + 3).split(': ')[0])).toEqual([
      'dashbord',
      'dashboard.aprove',
      'dashboard.reply[1]',
      'tabs.talk[0]',
      'dashboard',
    ]);

    expect(lines.at(-1)).toContain('g is bound to both approve and graph');
  });

  it('reports malformed YAML', () => {
    const fixture = withYaml('dashboard: [a\n');

    expect(errorOf(fixture)).toContain(`Invalid keybindings (1 problem):\n  ${fixture.file}: invalid YAML: `);
  });

  it('reports a file it cannot read instead of using the defaults', () => {
    const fixture = missing();
    fs.mkdirSync(fixture.file, { recursive: true });

    expect(errorOf(fixture)).toContain(`  ${fixture.file}: could not read the file: EISDIR`);
  });
});

describe('KeybindingsFile.writeTemplate', () => {
  const ACTION_LINE = /^( +)# ([a-z-]+: \[.*\])$/gm;

  it('writes a file that changes nothing', () => {
    const fixture = missing();

    fixture.keybindings.writeTemplate();

    expect(keysOf(fixture.keybindings.load())).toEqual(keysOf(DEFAULT_KEY_BINDINGS));
    expect(fixture.keybindings.load().customKeysFile).toBeUndefined();
  });

  it('loads equal to the defaults with every action line uncommented', () => {
    const fixture = withYaml(KeybindingsFile.template().replace(ACTION_LINE, '$1$2'));

    const keys = fixture.keybindings.load();

    expect(keysOf(keys)).toEqual(keysOf(DEFAULT_KEY_BINDINGS));
    const defaults = KEY_SCOPES.flatMap(scope => keys.inScope(scope)).filter(binding => binding.source === 'default');
    expect(defaults.map(binding => binding.row.action)).toEqual(['help-close']);
  });

  it('opens with the grammar, then lists each context with its actions', () => {
    const lines = KeybindingsFile.template().split('\n');

    expect(lines[0]).toBe('# fac keybindings. Uncomment an action to change its keys, and keep the quotes.');
    const dashboard = lines.indexOf('dashboard:');

    expect(lines.slice(dashboard, dashboard + 3)).toEqual([
      'dashboard:',
      '  # Select the previous task',
      '  # up: ["up", "k"]',
    ]);

    expect(lines).toContain('  # (not remappable) help-close: any other key - Close this help');
    expect(lines.filter(line => /^[a-z-]+:$/.test(line))).toEqual(KEY_SCOPES.map(scope => `${scope}:`));
  });

  it('names every modifier, named key and text context in the grammar, in lines of at most 80 columns', () => {
    const lines = KeybindingsFile.template().split('\n');
    const header = lines.slice(0, lines.indexOf(''));
    const words = new Set(header.join(' ').split(/[^a-z-]+/));

    const names = [...KEY_MODIFIERS, ...NAMED_KEYS, ...Object.keys(TEXT_SCOPE_TARGETS)];
    expect(names.filter(name => !words.has(name))).toEqual([]);
    expect(header.filter(line => !line.startsWith('# ') || line.length > 80)).toEqual([]);
  });

  it('names every action and description', () => {
    const template = KeybindingsFile.template();

    for (const row of KEY_BINDINGS) {
      expect(template).toContain(`${row.action}: `);
      expect(template).toContain(row.description);
    }
  });

  it('never overwrites a file', () => {
    const fixture = withYaml('dashboard: {approve: [g], graph: [G]}\n');

    expect(() => {
      fixture.keybindings.writeTemplate();
    }).toThrow(
      new FactoryError(`${fixture.file} already exists; edit it, or move it aside and run fac keys --init again.`)
    );

    expect(fixture.read()).toBe('dashboard: {approve: [g], graph: [G]}\n');
  });

  it('says why it cannot write', () => {
    const fixture = missing();
    fs.writeFileSync(path.dirname(fixture.file), 'a file, not a directory');

    expect(() => {
      fixture.keybindings.writeTemplate();
    }).toThrow(`Could not write ${fixture.file}: `);
  });
});

describe('README', () => {
  it('documents the file', () => {
    const readme = fs.readFileSync(path.join(path.dirname(packageDefaultsDir()), 'README.md'), 'utf8');
    const section = readme.slice(readme.indexOf('### Keybindings'), readme.indexOf('## Dashboard keys'));

    const names = [
      'keybindings.yml',
      'XDG_CONFIG_HOME',
      'fac keys --init',
      'cmd',
      ...KEY_SCOPES,
      ...NAMED_KEYS,
      ...KEY_MODIFIERS,
    ];

    expect(names.filter(name => !section.includes(name))).toEqual([]);
  });
});
