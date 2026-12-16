import { Box } from 'ink';

import type { PaneContent } from '../hit-regions.js';
import type { CardWindow, OverviewWindows } from './overview-windows.js';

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
import { type OverviewCard, perCard } from './overview-card-specs.js';

export interface OverviewTabProps {
  readonly windows: OverviewWindows;
  readonly arrangement: OverviewLayout['arrangement'];
  readonly boxes: OverviewCardBoxes;
  /** Row of the selected link (selectableRows[link]); undefined when there is none. */
  readonly selectedRow: number | undefined;
  /** Its border is cyan; the selected link is highlighted while its card has the focus. */
  readonly focusedCard: OverviewCard | undefined;
  /** model.boardsNotice: one yellow row above the cards, cut to `columns`; the layout reserves it. */
  readonly notice: string | undefined;
  readonly columns: number;
}

const CARD_TITLES = perCard(({ title }) => title);

function highlighted(line: StyledLine): StyledLine {
  return { spans: line.spans.map(piece => ({ ...piece, tone: 'ink', background: 'cyan' })) };
}

function withHighlight(content: PaneContent, selectedRow: number | undefined): readonly StyledLine[] {
  return content.lines.map((line, index) => (index === selectedRow ? highlighted(line) : line));
}

function OverviewCardBox(props: {
  readonly card: OverviewCard;
  readonly window: CardWindow;
  readonly box: ScreenBox;
  readonly focused: boolean;
  readonly selectedRow: number | undefined;
}) {
  const { card, window, box, focused, selectedRow } = props;

  return (
    <Card title={CARD_TITLES[card]} subtitle={window.subtitle} focused={focused} width={box.width} height={box.height}>
      <TextViewport
        lines={focused && card === 'links' ? withHighlight(window, selectedRow) : window.lines}
        scroll={window.scroll}
        height={box.height - CARD_CHROME_ROWS}
        emptyText=""
        position={false}
      />
    </Card>
  );
}

/** The boards notice, Brief and Artifacts (side by side or stacked), then Decisions, then Live chat taking the leftover rows. */
export function OverviewTab(props: OverviewTabProps) {
  const { windows, arrangement, boxes, selectedRow, focusedCard, notice } = props;

  const cardBox = (card: OverviewCard) => (
    <OverviewCardBox
      key={card}
      card={card}
      window={windows.cards[card]}
      box={boxes[card]}
      focused={focusedCard === card}
      selectedRow={selectedRow}
    />
  );

  return (
    <Box flexDirection="column" flexShrink={0}>
      {notice === undefined ? null : (
        <StyledLineText line={{ spans: clipSpans([span(notice, 'yellow')], props.columns) }} />
      )}
      <Box flexDirection={arrangement === 'side-by-side' ? 'row' : 'column'} flexShrink={0}>
        {cardBox('brief')}
        {cardBox('links')}
      </Box>
      {cardBox('decisions')}
      {cardBox('liveChat')}
    </Box>
  );
}
