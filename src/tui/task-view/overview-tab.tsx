import { Box } from 'ink';

import type { PaneContent } from '../hit-regions.js';
import type { OverviewWindows } from './overview-windows.js';
import type { OverviewCard } from './task-view-state.js';

import { Card } from '../card.js';
import {
  CARD_CHROME_ROWS,
  type OverviewCardBoxes,
  type OverviewLayout,
  type Box as ScreenBox,
} from '../screen-layout.js';
import { StyledLineText } from '../text/styled-line.js';
import { span, type StyledLine } from '../text/styled-text.js';
import { TextViewport } from '../text/text-viewport.js';
import { clipSpans } from '../text/word-wrap.js';

export interface OverviewTabProps {
  readonly windows: OverviewWindows;
  readonly arrangement: OverviewLayout['arrangement'];
  readonly boxes: OverviewCardBoxes;
  /** Row of the selected Artifacts link (selectableRows[link]); undefined when there is none. */
  readonly selectedRow: number | undefined;
  /** Shown after the Live chat heading: model.stagePersona. */
  readonly liveChatSubtitle: string | undefined;
  /** Its border is cyan; the selected link is highlighted while it is Artifacts. */
  readonly focusedCard: OverviewCard | undefined;
  /** model.boardsNotice: one yellow row above the cards, cut to `columns`; the layout reserves it. */
  readonly notice: string | undefined;
  readonly columns: number;
}

function highlighted(line: StyledLine): StyledLine {
  return { spans: line.spans.map(piece => ({ ...piece, tone: 'ink', background: 'cyan' })) };
}

function CardBody({ content, box }: { readonly content: PaneContent; readonly box: ScreenBox }) {
  return (
    <TextViewport
      lines={content.lines}
      scroll={content.scroll}
      height={box.height - CARD_CHROME_ROWS}
      emptyText=""
      position={false}
    />
  );
}

function artifactsContent(windows: OverviewWindows, selectedRow: number | undefined, focused: boolean): PaneContent {
  if (!focused || selectedRow === undefined) {
    return windows.artifacts;
  }
  const lines = windows.artifacts.lines.map((line, index) => (index === selectedRow ? highlighted(line) : line));

  return { ...windows.artifacts, lines };
}

/** The boards notice, Brief and Artifacts (side by side or stacked), then Decisions, then Live chat taking the leftover rows. */
export function OverviewTab(props: OverviewTabProps) {
  const { windows, arrangement, boxes, selectedRow, liveChatSubtitle, focusedCard, notice } = props;
  const sideBySide = arrangement === 'side-by-side';

  const brief = (
    <Card title="Brief" focused={focusedCard === 'brief'} width={boxes.brief.width} height={boxes.brief.height}>
      <CardBody content={windows.brief} box={boxes.brief} />
    </Card>
  );

  const artifactsFocused = focusedCard === 'artifacts';

  const artifacts = (
    <Card title="Artifacts" focused={artifactsFocused} width={boxes.artifacts.width} height={boxes.artifacts.height}>
      <CardBody content={artifactsContent(windows, selectedRow, artifactsFocused)} box={boxes.artifacts} />
    </Card>
  );

  return (
    <Box flexDirection="column" flexShrink={0}>
      {notice === undefined ? null : (
        <StyledLineText line={{ spans: clipSpans([span(notice, 'yellow')], props.columns) }} />
      )}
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
      <Card
        title="Decisions"
        focused={focusedCard === 'decisions'}
        width={boxes.decisions.width}
        height={boxes.decisions.height}
      >
        <CardBody content={windows.decisions} box={boxes.decisions} />
      </Card>
      <Card
        title="Live chat"
        subtitle={liveChatSubtitle}
        focused={focusedCard === 'liveChat'}
        width={boxes.liveChat.width}
        height={boxes.liveChat.height}
      >
        <CardBody content={windows.liveChat} box={boxes.liveChat} />
      </Card>
    </Box>
  );
}
