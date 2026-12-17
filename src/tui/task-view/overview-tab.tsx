import { Box } from 'ink';

import type { PaneContent } from '../hit-regions.js';
import type { OverviewLayout } from '../overview-layout.js';
import type { CardWindow, OverviewWindows } from './overview-windows.js';

import { Card } from '../card.js';
import { PlacedBox } from '../placed-box.js';
import { CARD_CHROME_ROWS, innerWidth, type Box as ScreenBox } from '../screen-layout.js';
import { StyledLineText } from '../text/styled-line.js';
import { span, type StyledLine } from '../text/styled-text.js';
import { TextViewport } from '../text/text-viewport.js';
import { clipSpans } from '../text/word-wrap.js';
import { OVERVIEW_CARD_SPECS, type OverviewCard, perCard } from './overview-card-specs.js';

export interface OverviewTabProps {
  readonly layout: OverviewLayout;
  readonly windows: OverviewWindows;
  /** Row of the selected link (selectableRows[link]); undefined when there is none. */
  readonly selectedRow: number | undefined;
  /** Its border is cyan; the selected link is highlighted while its card has the focus. */
  readonly focusedCard: OverviewCard | undefined;
  /** model.boardsNotice: one yellow row above the cards, cut to the panel; the layout reserves it. */
  readonly notice: string | undefined;
  /** The whole panel, which the boxes of `layout` lie in. */
  readonly panel: ScreenBox;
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

/** A card with nothing to say, its text in line with that of the bordered cards. */
function CompactCard(props: {
  readonly title: string;
  readonly line: StyledLine | undefined;
  readonly box: ScreenBox;
  readonly focused: boolean;
}) {
  const { title, line, box, focused } = props;
  const label = focused ? span(`${title}: `, 'cyan', { bold: true }) : span(`${title}: `, 'dim');

  return (
    <Box paddingX={2} width={box.width} height={box.height} overflow="hidden" flexShrink={0}>
      <StyledLineText line={{ spans: clipSpans([label, ...(line?.spans ?? [])], innerWidth(box.width)) }} />
    </Box>
  );
}

function hiddenCardsText(hidden: readonly OverviewCard[]): string {
  const titles = hidden.map(card => CARD_TITLES[card]).join(', ');

  return hidden.length === 1 ? `1 more card: ${titles}` : `${hidden.length} more cards: ${titles}`;
}

/** The boards notice on the first row, the cards where the layout puts them, and the titles of the rest on the last row. */
export function OverviewTab(props: OverviewTabProps) {
  const { layout, windows, selectedRow, focusedCard, notice, panel } = props;
  const { width, height } = panel;
  const lastRow = { ...panel, y: panel.y + height - 1, height: 1 };

  const cardBox = (card: OverviewCard, box: ScreenBox) => {
    const focused = focusedCard === card;
    if (layout.compact.includes(card)) {
      const [line] = windows.cards[card].lines;

      return <CompactCard title={CARD_TITLES[card]} line={line} box={box} focused={focused} />;
    }

    return (
      <OverviewCardBox card={card} window={windows.cards[card]} box={box} focused={focused} selectedRow={selectedRow} />
    );
  };

  return (
    <Box width={width} height={height} flexShrink={0}>
      {notice === undefined ? null : (
        <PlacedBox box={{ ...panel, height: 1 }} within={panel}>
          <StyledLineText line={{ spans: clipSpans([span(notice, 'yellow')], width) }} />
        </PlacedBox>
      )}
      {OVERVIEW_CARD_SPECS.map(({ id }) => {
        const box = layout.boxes[id];

        return box === undefined ? null : (
          <PlacedBox key={id} box={box} within={panel}>
            {cardBox(id, box)}
          </PlacedBox>
        );
      })}
      {layout.hidden.length === 0 ? null : (
        <PlacedBox box={lastRow} within={panel}>
          <StyledLineText line={{ spans: clipSpans([span(hiddenCardsText(layout.hidden), 'dim')], width) }} />
        </PlacedBox>
      )}
    </Box>
  );
}
