import { Box } from 'ink';

import { Card } from './card.js';
import type { PaneContent } from './hit-regions.js';
import type { OverviewWindows } from './overview-windows.js';
import type { OverviewLayout } from './screen-layout.js';
import type { StyledLine } from './styled-text.js';
import { TextViewport } from './text-viewport.js';

export interface OverviewTabProps {
  readonly windows: OverviewWindows;
  readonly layout: OverviewLayout;
  /** Full outer width. */
  readonly columns: number;
  /** Row of the selected Artifacts link (selectableRows[link]); undefined when there is none. */
  readonly selectedRow: number | undefined;
  /** Shown after the Live chat heading: model.stagePersona. */
  readonly liveChatSubtitle: string | undefined;
  /** Panel focus: Artifacts border cyan and the selected link highlighted. */
  readonly focused: boolean;
}

function highlighted(line: StyledLine): StyledLine {
  return { spans: line.spans.map((piece) => ({ ...piece, tone: 'ink', background: 'cyan' })) };
}

function CardBody({ content, rows }: { readonly content: PaneContent; readonly rows: number }) {
  return <TextViewport lines={content.lines} scroll={content.scroll} height={rows} emptyText="" position={false} />;
}

function artifactsContent(windows: OverviewWindows, selectedRow: number | undefined, focused: boolean): PaneContent {
  if (!focused || selectedRow === undefined) return windows.artifacts;
  const lines = windows.artifacts.lines.map((line, index) => (index === selectedRow ? highlighted(line) : line));
  return { ...windows.artifacts, lines };
}

/** Brief and Artifacts (side by side or stacked), then Decisions, then Live chat taking the leftover rows. */
export function OverviewTab({ windows, layout, columns, selectedRow, liveChatSubtitle, focused }: OverviewTabProps) {
  const sideBySide = layout.arrangement === 'side-by-side';
  const brief = (
    <Card title="Brief" focused={false} width={layout.briefOuter} height={layout.briefBody + 3}>
      <CardBody content={windows.brief} rows={layout.briefBody} />
    </Card>
  );
  const artifacts = (
    <Card title="Artifacts" focused={focused} width={layout.artifactsOuter} height={layout.artifactsBody + 3}>
      <CardBody content={artifactsContent(windows, selectedRow, focused)} rows={layout.artifactsBody} />
    </Card>
  );
  return (
    <Box flexDirection="column" flexShrink={0}>
      {sideBySide ? (
        <Box flexShrink={0}>
          {brief}
          {artifacts}
        </Box>
      ) : (
        <>
          {brief}
          {artifacts}
        </>
      )}
      <Card title="Decisions" focused={false} width={columns} height={layout.decisionsBody + 3}>
        <CardBody content={windows.decisions} rows={layout.decisionsBody} />
      </Card>
      <Card title="Live chat" subtitle={liveChatSubtitle} focused={false} width={columns} height={layout.liveChatBody + 3}>
        <CardBody content={windows.liveChat} rows={layout.liveChatBody} />
      </Card>
    </Box>
  );
}
