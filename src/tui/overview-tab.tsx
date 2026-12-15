import { Box, Text } from 'ink';

import { StyledLineText } from './styled-line.js';
import type { TaskViewModel } from './task-view-model.js';

export interface OverviewTabProps {
  readonly model: TaskViewModel;
  /** Index of the selected artifact link. */
  readonly link: number;
}

const DECISIONS_SHOWN = 6;

function BriefColumn({ preview }: { readonly preview: readonly string[] }) {
  return (
    <Box flexDirection="column" width="40%" paddingRight={2}>
      <Text bold>Brief</Text>
      {preview.length === 0 ? <Text dimColor>No brief.md yet.</Text> : null}
      {preview.map((line, index) => (
        <Text key={index} wrap="truncate-end">
          {line}
        </Text>
      ))}
      <Text dimColor>more in the Brief tab</Text>
    </Box>
  );
}

function ArtifactsColumn({ model, link }: OverviewTabProps) {
  return (
    <Box flexDirection="column" width="60%">
      <Text bold>Artifacts</Text>
      {model.artifacts.length === 0 ? <Text dimColor>No links yet.</Text> : null}
      {model.artifacts.map((artifact, index) => (
        <Text key={artifact.url} wrap="truncate-end" inverse={index === link}>
          {`${index === link ? '> ' : '  '}${artifact.label}: ${artifact.url}`}
        </Text>
      ))}
      {model.artifacts.length > 0 ? <Text dimColor>up/down select  c copy  o open</Text> : null}
    </Box>
  );
}

/** The task view's first tab: the unpublished boards notice, brief and artifacts side by side, then decisions and the latest chat. */
export function OverviewTab({ model, link }: OverviewTabProps) {
  const decisions = model.decisions.slice(-DECISIONS_SHOWN);
  return (
    <Box flexDirection="column">
      {model.boardsNotice === undefined ? null : (
        <Text color="yellow" wrap="truncate-end">
          {model.boardsNotice}
        </Text>
      )}
      <Box>
        <BriefColumn preview={model.briefPreview} />
        <ArtifactsColumn model={model} link={link} />
      </Box>
      <Text bold>Decisions</Text>
      {decisions.length === 0 ? <Text dimColor>None yet.</Text> : null}
      {decisions.map((decision, index) => (
        <Text key={index} wrap="truncate-end">{`- ${decision}`}</Text>
      ))}
      <Text bold>Live chat</Text>
      {model.liveChat.length === 0 ? <Text dimColor>Nothing said yet.</Text> : null}
      {model.liveChat.map((line, index) => (
        <StyledLineText key={index} line={line} />
      ))}
      <Text dimColor>t to type a message</Text>
    </Box>
  );
}
