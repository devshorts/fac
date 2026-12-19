import type { UserConfigPaths } from '../../../paths/user-config-paths.js';
import type { CliContext } from '../../cli-context.js';
import type { CommandSpec } from '../../command-spec.js';

import { type KeyBindingSet, UNBOUND_TEXT } from '../../../tui/key-binding-set.js';
import { KEY_BINDINGS } from '../../../tui/key-bindings.js';
import { KEY_SCOPES, type KeyScope } from '../../../tui/key-scopes.js';
import { KeybindingsFile } from '../../../tui/keybindings-file.js';

const ACTION_COLUMN_WIDTH = Math.max(...KEY_BINDINGS.map(row => row.action.length)) + 2;

export function keysCommand(context: CliContext): CommandSpec {
  return {
    name: 'keys',
    description: 'Show the TUI keys per context: the defaults merged with your keybindings.yml',
    group: 'Inspect',
    options: [
      {
        flags: '--init',
        description:
          'Write a keybindings.yml with every action and its default keys commented out; never overwrites a file',
      },
    ],
    examples: [
      { run: 'fac keys', explain: 'Show the keys in every context; (user) marks the ones you set' },
      { run: 'fac keys --init', explain: 'Start a keybindings.yml from the defaults' },
      { run: 'fac keys | grep approve', explain: 'Find the keys for one action in every context' },
    ],
    action: invocation => {
      context.io.out(invocation.flag('init') ? writeStarterFile(context.userConfig) : formatKeys(context.userConfig));
    },
  };
}

function writeStarterFile({ keybindingsFile }: UserConfigPaths): string {
  new KeybindingsFile(keybindingsFile).writeTemplate();

  return `Wrote ${keybindingsFile}. Uncomment a line to change its keys; fac keys shows the result.`;
}

function formatKeys({ keybindingsFile }: UserConfigPaths): string {
  const file = new KeybindingsFile(keybindingsFile);
  const keys = file.load();
  const source = file.exists() ? keybindingsFile : `${keybindingsFile} (not found, using defaults)`;

  return [source, ...KEY_SCOPES.flatMap(scope => ['', scope, ...contextLines(keys, scope)])].join('\n');
}

function contextLines(keys: KeyBindingSet, scope: KeyScope): string[] {
  return keys.inScope(scope).map(({ row, source }) => {
    const text = keys.keyText(row.action, scope) ?? UNBOUND_TEXT;

    return `  ${row.action.padEnd(ACTION_COLUMN_WIDTH)}${text}${source === 'user' ? ' (user)' : ''}`;
  });
}
