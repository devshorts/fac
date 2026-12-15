import { Text } from 'ink';

import type { StyledLine } from './task-view-model.js';

/** One line of view text, coloured by tone and cut at the right edge. */
export function StyledLineText({ line }: { readonly line: StyledLine }) {
  return (
    <Text
      wrap="truncate-end"
      dimColor={line.tone === 'dim'}
      bold={line.tone === 'you' || line.tone === 'agent'}
      color={line.tone === 'you' ? 'yellow' : line.tone === 'agent' ? 'cyan' : undefined}
    >
      {line.text.length > 0 ? line.text : ' '}
    </Text>
  );
}
