import { Box, Text } from 'ink';

import { KEY_BINDINGS } from './key-bindings.js';

const KEY_COLUMN_WIDTH = Math.max(...KEY_BINDINGS.map((binding) => binding.key.length)) + 2;

export function HelpOverlay() {
  return (
    <Box flexDirection="column" borderStyle="double" paddingX={1}>
      <Text bold>Keys</Text>
      {KEY_BINDINGS.map((binding) => (
        <Text key={binding.action}>
          <Text color="cyan">{binding.key.padEnd(KEY_COLUMN_WIDTH)}</Text>
          <Text>{binding.description}</Text>
        </Text>
      ))}
      <Text dimColor>Press any key to close.</Text>
    </Box>
  );
}

export function KeyFooter() {
  return (
    <Text dimColor wrap="wrap">
      {KEY_BINDINGS.map((binding) => `${binding.key} ${binding.label}`).join('  ')}
    </Text>
  );
}
