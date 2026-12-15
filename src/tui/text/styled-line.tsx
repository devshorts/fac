import { Text } from 'ink';

import type { Span, StyledLine } from './styled-text.js';

import { osc8 } from '../terminal/terminal-hyperlink.js';
import { toneColor } from './theme.js';

function SpanText({ piece }: { readonly piece: Span }) {
  return (
    <Text
      color={toneColor(piece.tone)}
      backgroundColor={piece.background === undefined ? undefined : toneColor(piece.background)}
      bold={piece.bold ?? false}
      underline={piece.underline ?? false}
    >
      {piece.url === undefined ? piece.text : osc8(piece.url, piece.text)}
    </Text>
  );
}

/** One line of view text; widths are fitted by the pure modules, so nothing here wraps or cuts. */
export function StyledLineText({ line }: { readonly line: StyledLine }) {
  if (line.spans.length === 0) {
    return <Text> </Text>;
  }

  return (
    <Text>
      {line.spans.map((piece, index) => (
        <SpanText key={index} piece={piece} />
      ))}
    </Text>
  );
}
