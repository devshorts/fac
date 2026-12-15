import { Box, Text } from 'ink';

import { footerText, KEY_BINDINGS, REORDER_TERMINAL_NOTE, type KeyBinding, type KeyScope } from './key-bindings.js';

const KEY_COLUMN_WIDTH = Math.max(...KEY_BINDINGS.map((binding) => binding.key.length)) + 2;

interface HelpSection {
  readonly heading: string;
  readonly matches: (binding: KeyBinding) => boolean;
  /** Dim lines printed below the section's keys. */
  readonly note?: string;
}

function only(scope: KeyScope): HelpSection['matches'] {
  return (binding) => binding.scopes.length === 1 && binding.scopes[0] === scope;
}

const SECTIONS: readonly HelpSection[] = [
  { heading: 'In the task list', matches: only('list'), note: REORDER_TERMINAL_NOTE },
  { heading: 'In the task view', matches: only('view') },
  {
    heading: 'In both',
    matches: (binding) => binding.scopes.includes('list') && binding.scopes.includes('view'),
  },
  { heading: 'In the approve prompt', matches: only('confirm') },
  { heading: 'In the graph', matches: only('graph') },
];

function BindingRow({ binding }: { readonly binding: KeyBinding }) {
  return (
    <Text>
      <Text color="cyan">{binding.key.padEnd(KEY_COLUMN_WIDTH)}</Text>
      <Text>{binding.description}</Text>
    </Text>
  );
}

export function HelpOverlay() {
  return (
    <Box flexDirection="column" borderStyle="double" paddingX={1}>
      {SECTIONS.map((section) => (
        <Box key={section.heading} flexDirection="column">
          <Text bold>{section.heading}</Text>
          {KEY_BINDINGS.filter(section.matches).map((binding) => (
            <BindingRow key={binding.action} binding={binding} />
          ))}
          {section.note?.split('\n').map((line) => (
            <Text key={line} dimColor>
              {line}
            </Text>
          ))}
        </Box>
      ))}
      <Text dimColor>Press esc or any key to close.</Text>
    </Box>
  );
}

export function KeyFooter({ scope }: { readonly scope: KeyScope }) {
  return (
    <Text dimColor wrap="wrap">
      {footerText(scope)}
    </Text>
  );
}
