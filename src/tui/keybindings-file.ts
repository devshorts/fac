import fs from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';

import { type ConfigIssue, FactoryConfigError } from '../config/loader.js';
import { errorMessage, FactoryError } from '../engine/errors.js';
import { DEFAULT_KEY_BINDINGS, type EffectiveBinding, KeyBindingSet } from './key-binding-set.js';
import { ANY_OTHER_KEY } from './key-binding.js';
import { TEXT_SCOPE_TARGETS } from './key-bindings.js';
import { KEY_SCOPES } from './key-scopes.js';
import { KEY_MODIFIERS, NAMED_KEYS } from './key-spec.js';
import { KeybindingsReader } from './keybindings-reader.js';
import { wrapLines } from './text/word-wrap.js';

const TEMPLATE_COLUMNS = 80;
const COMMENT_PREFIX = '# ';

const TEMPLATE_GRAMMAR = [
  'fac keybindings. Uncomment an action to change its keys, and keep the quotes.',
  'A listed action replaces its default keys in that context; [] unbinds it.',
  `A key is optional modifiers (${KEY_MODIFIERS.join(', ')}) joined with +, then one printable character or one of: ${NAMED_KEYS.join(', ')}.`,
  'Examples: g, K, ?, shift+up, ctrl+g.',
  `In ${new Intl.ListFormat('en').format(Object.keys(TEXT_SCOPE_TARGETS))}, letters are text: a character or space there needs ctrl or alt.`,
  'macOS terminals never send cmd. alt needs "Use Option as Meta key" (Terminal.app) or "Esc+" (iTerm2).',
  'Run fac keys to see the keys in effect.',
];

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && (error as NodeJS.ErrnoException).code === code;
}

function templateHeader(): string {
  const lines = wrapLines(TEMPLATE_GRAMMAR, TEMPLATE_COLUMNS - COMMENT_PREFIX.length);

  return lines.map(line => `${COMMENT_PREFIX}${line}\n`).join('');
}

function templateLines({ scope, row, keys }: EffectiveBinding): string {
  if (keys === ANY_OTHER_KEY) {
    return `  # (not remappable) ${row.action}: ${DEFAULT_KEY_BINDINGS.keyText(row.action, scope)} - ${row.description}`;
  }

  return `  # ${row.description}\n  # ${row.action}: [${keys.map(spec => JSON.stringify(spec.text)).join(', ')}]`;
}

/** The user's keybindings.yml: `<context>: { <action>: [<key spec>, ...] }`, merged over the default keys. */
export class KeybindingsFile {
  constructor(readonly file: string) {}

  /** A file that changes nothing: every context with its actions and default keys commented out. */
  static template(): string {
    const contexts = KEY_SCOPES.map(scope =>
      [`${scope}:`, ...DEFAULT_KEY_BINDINGS.inScope(scope).map(templateLines), ''].join('\n')
    );

    return [templateHeader(), ...contexts].join('\n');
  }

  exists(): boolean {
    return fs.existsSync(this.file);
  }

  /** The keys in effect; the defaults when the file is missing. Throws FactoryConfigError listing every problem. */
  load(): KeyBindingSet {
    const reader = new KeybindingsReader(this.file);
    const yaml = this.readText();
    if (yaml === undefined) {
      return DEFAULT_KEY_BINDINGS;
    }

    const keys = KeyBindingSet.withOverrides(reader.overrides(this.parse(yaml)), this.file);
    reader.reportConflicts(keys);
    if (reader.issues.length > 0) {
      throw this.invalid(reader.issues);
    }

    return keys;
  }

  /** Writes the template with its directory. Throws FactoryError when the file exists or cannot be written. */
  writeTemplate(): void {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, KeybindingsFile.template(), { flag: 'wx' });
    } catch (error) {
      if (hasCode(error, 'EEXIST') && this.exists()) {
        throw new FactoryError(`${this.file} already exists; edit it, or move it aside and run fac keys --init again.`);
      }
      throw new FactoryError(`Could not write ${this.file}: ${errorMessage(error)}`);
    }
  }

  private invalid(issues: readonly ConfigIssue[]): FactoryConfigError {
    return new FactoryConfigError(issues, 'Invalid keybindings');
  }

  private parse(yaml: string): unknown {
    try {
      return parseYaml(yaml);
    } catch (error) {
      throw this.invalid([this.wholeFileIssue(`invalid YAML: ${errorMessage(error)}`)]);
    }
  }

  private readText(): string | undefined {
    try {
      return fs.readFileSync(this.file, 'utf8');
    } catch (error) {
      if (hasCode(error, 'ENOENT')) {
        return undefined;
      }
      throw this.invalid([this.wholeFileIssue(`could not read the file: ${errorMessage(error)}`)]);
    }
  }

  private wholeFileIssue(message: string): ConfigIssue {
    return { file: this.file, path: '', message };
  }
}
