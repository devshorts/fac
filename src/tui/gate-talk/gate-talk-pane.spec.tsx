import { Box, Text } from 'ink';
import { render } from 'ink-testing-library';
import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';

import type { ChatBlock } from '../../views/chat-model.js';

import { FOLLOW } from '../task-view/task-view-state.js';
import { ThemeContext, themeFor } from '../text/theme.js';
import { buildGateTalkPane, GATE_TALK_TEXT, type GateTalkPaneModel } from './gate-talk-layout.js';
import { GateTalkPane } from './gate-talk-pane.js';

const DETAIL_ROWS = 20;
const INPUT = 'the input';

const BLOCKS: readonly ChatBlock[] = Array.from({ length: 30 }, (_, index) => ({
  kind: 'message',
  speaker: 'you',
  name: 'you',
  at: '2026-01-01T10:00:00.000Z',
  text: `point ${index + 1}`,
}));

function modelOf(blocks: readonly ChatBlock[], width: number): GateTalkPaneModel {
  return buildGateTalkPane({ blocks, draft: { text: '' }, scroll: FOLLOW, detailRows: DETAIL_ROWS, width });
}

function rowsOf(model: GateTalkPaneModel, width: number): string[] {
  const input = (
    <Box height={model.layout.inputRows} flexShrink={0}>
      <Text>{INPUT}</Text>
    </Box>
  );

  const { lastFrame, unmount } = render(
    <ThemeContext.Provider value={themeFor('truecolor')}>
      <Box flexDirection="column" width={width}>
        <GateTalkPane model={model} width={width} input={input} />
      </Box>
    </ThemeContext.Provider>
  );

  const frame = stripVTControlCharacters(lastFrame() ?? '');
  unmount();

  return frame.split('\n').map(row => row.trimEnd());
}

describe('GateTalkPane', () => {
  it.each([30, 40, 60, 72, 73])('shows the whole text, the conversation and the input at %i columns', width => {
    const model = modelOf(BLOCKS, width);
    const { questionRows, textRows, conversationRows } = model.layout;

    const rows = rowsOf(model, width);

    expect(rows.slice(0, textRows).join(' ').trimEnd()).toBe(GATE_TALK_TEXT);
    expect(rows[textRows + conversationRows - 2]).toContain('point 30');
    expect(rows[textRows + conversationRows - 1]).toMatch(/^\^ \d+ more above$/);
    expect(rows.indexOf(INPUT)).toBe(textRows + conversationRows);
    expect(questionRows + rows.length).toBe(DETAIL_ROWS);
  });

  it('puts the input right under the text while nothing was said', () => {
    expect(rowsOf(modelOf([], 100), 100).slice(0, 2)).toEqual([GATE_TALK_TEXT, INPUT]);
  });
});
