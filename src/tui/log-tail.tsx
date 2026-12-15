import { Box, Text } from 'ink';

export interface LogTailProps {
  readonly title: string;
  readonly lines: readonly string[];
}

export function LogTail({ title, lines }: LogTailProps) {
  return (
    <Box flexDirection="column" borderStyle="round" paddingX={1}>
      <Text dimColor>{title}</Text>
      {lines.length === 0 ? <Text dimColor>No output yet.</Text> : lines.map((line, index) => <Text key={index} wrap="truncate-end">{line}</Text>)}
    </Box>
  );
}
