import { Box, Text, useWindowSize } from 'ink';
import { type ReactElement, useEffect } from 'react';
import stringWidth from 'string-width';

import type { PtySize } from '../../process/pty-launcher.js';
import type { ControlSession } from './control-session.js';
import type { TerminalRun, TerminalScreen } from './terminal-screen.js';

import { useControlSession } from './use-control-session.js';

/** The rows under the control pane that the tab bar takes. */
export const TAB_BAR_ROWS = 1;

/** The pty size of the control pane in a window of columns x rows cells: rows less TAB_BAR_ROWS, each side >= 1. */
export function controlPaneSize(columns: number, rows: number): PtySize {
  return { columns: Math.max(1, columns), rows: Math.max(1, rows - TAB_BAR_ROWS) };
}

/** The runs of a row with the cursor cell split out and drawn inverse. */
function withCursor(runs: readonly TerminalRun[], cursorX: number): readonly TerminalRun[] {
  let cell = 0;

  return runs.flatMap(run => {
    const chars = Array.from(run.text);
    const widths = chars.map(char => stringWidth(char));
    const runCells = widths.reduce((sum, width) => sum + width, 0);
    if (cursorX < cell || cursorX >= cell + runCells) {
      cell += runCells;

      return [run];
    }
    let offset = cell;

    const index = widths.findIndex(width => {
      if (cursorX < offset + width) {
        return true;
      }
      offset += width;

      return false;
    });

    cell += runCells;

    return [
      { ...run, text: chars.slice(0, index).join('') },
      { ...run, text: chars[index] ?? ' ', inverse: !run.inverse },
      { ...run, text: chars.slice(index + 1).join('') },
    ].filter(part => part.text !== '');
  });
}

function rowRuns(screen: TerminalScreen, y: number): readonly TerminalRun[] {
  const runs = screen.lines[y] ?? [];
  const { cursor } = screen;

  return cursor.visible && cursor.y === y ? withCursor(runs, cursor.x) : runs;
}

function RunText({ run }: { readonly run: TerminalRun }): ReactElement {
  return (
    <Text
      color={run.fg}
      backgroundColor={run.bg}
      bold={run.bold}
      dimColor={run.dim}
      italic={run.italic}
      underline={run.underline}
      inverse={run.inverse}
      strikethrough={run.strikethrough}
    >
      {run.text}
    </Text>
  );
}

/** The control session's screen, kept at the window size less the tab bar. */
export function ControlPane({ session }: { readonly session: ControlSession }): ReactElement {
  const { columns, rows } = useWindowSize();
  useControlSession(session);
  const size = controlPaneSize(columns, rows);

  useEffect(() => {
    session.resize({ columns: size.columns, rows: size.rows });
  }, [session, size.columns, size.rows]);

  const screen = session.screen();

  return (
    <Box flexDirection="column" height={size.rows} overflow="hidden">
      {screen.lines.map((_, y) => (
        <Text key={y} wrap="truncate">
          {rowRuns(screen, y).map((run, x) => (
            <RunText key={x} run={run} />
          ))}
        </Text>
      ))}
    </Box>
  );
}
